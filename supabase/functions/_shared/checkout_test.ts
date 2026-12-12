import assert from 'node:assert/strict'
import { createPaymentHandler, verifyPaymentHandler } from './checkout.ts'
import type { PaymentStore } from './payment-store.ts'
import type { PaystackClient } from './paystack.ts'

const appOrigin = 'https://linkdrop.example'
const orderCode = 'LD-0123456789ABCDEF'
const reference = 'ld-test-reference'
const authorizationUrl = 'https://checkout.paystack.com/test'
const preparedOrder = {
  order_id: 'order-id',
  total_cents: 45000,
  paystack_reference: reference,
  authorization_url: null,
  claimed: true,
}
const unconfirmedOrder = {
  order_id: 'order-id',
  total_cents: 45000,
  status: 'awaiting_payment',
  paid_at: null,
} as const
const customer = {
  orderCode: orderCode.toLowerCase(),
  buyerName: '  Kaya  ',
  buyerEmail: '  Kaya@EXAMPLE.com  ',
  buyerPhone: '+27 (0)82 123 4567',
  deliveryMethod: 'pickup',
  deliveryAddress: 'An address picked up from browser autofill',
}

function request(body: object): Request {
  return new Request(`${appOrigin}/edge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: appOrigin },
    body: JSON.stringify(body),
  })
}

function dependencies(store: Partial<PaymentStore>, paystack: Partial<PaystackClient>) {
  return {
    appOrigin,
    store: {
      prepare: () => assert.fail('Unexpected preparation call'),
      saveAuthorization: () => assert.fail('Unexpected save call'),
      releaseInitialization: () => assert.fail('Unexpected release call'),
      get: () => assert.fail('Unexpected order lookup'),
      applySuccess: () => assert.fail('Unexpected payment completion'),
      ...store,
    },
    paystack: {
      initialize: () => assert.fail('Unexpected Paystack initialization'),
      verify: () => assert.fail('Unexpected Paystack verification'),
      ...paystack,
    },
  }
}

Deno.test('initialization uses persisted cents and returns only a saved authorization URL', async () => {
  let saved = false
  const handler = createPaymentHandler(dependencies({
    prepare: (details) => {
      assert.deepEqual(details, {
        orderCode,
        buyerName: 'Kaya',
        buyerEmail: 'kaya@example.com',
        buyerPhone: '27821234567',
        deliveryMethod: 'pickup',
        deliveryAddress: null,
      })
      return Promise.resolve(preparedOrder)
    },
    saveAuthorization: (orderId, paymentReference, url) => {
      assert.deepEqual([orderId, paymentReference, url], ['order-id', reference, authorizationUrl])
      saved = true
      return Promise.resolve(true)
    },
  }, {
    initialize: (input) => {
      assert.deepEqual(input, {
        amount: 45000,
        callbackUrl: `${appOrigin}/pay/${orderCode}`,
        email: 'kaya@example.com',
        reference,
      })
      return Promise.resolve(authorizationUrl)
    },
  }))

  const response = await handler(request({ ...customer, amount: 1, callbackUrl: 'https://untrusted.example' }))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), appOrigin)
  assert.equal(saved, true)
  assert.deepEqual(await response.json(), { authorizationUrl, reference })
})

Deno.test('initialization reuses saved checkout and does not start a second concurrent payment', async () => {
  const active = createPaymentHandler(dependencies({
    prepare: () => Promise.resolve({ ...preparedOrder, claimed: false }),
  }, {}))
  assert.equal((await active(request(customer))).status, 409)

  const cached = createPaymentHandler(dependencies({
    prepare: () => Promise.resolve({ ...preparedOrder, claimed: false, authorization_url: authorizationUrl }),
  }, {}))
  const response = await cached(request(customer))
  assert.deepEqual(await response.json(), { authorizationUrl, reference })
})

Deno.test('a Paystack initialization failure releases the unpublished reference', async () => {
  let released = false
  const handler = createPaymentHandler(dependencies({
    prepare: () => Promise.resolve(preparedOrder),
    releaseInitialization: (orderId, paymentReference) => {
      assert.deepEqual([orderId, paymentReference], ['order-id', reference])
      released = true
      return Promise.resolve(true)
    },
  }, {
    initialize: () => Promise.reject(new Error('Paystack unavailable')),
  }))
  assert.equal((await handler(request(customer))).status, 502)
  assert.equal(released, true)
})

Deno.test('a stale initialization never exposes its Paystack URL', async () => {
  const handler = createPaymentHandler(dependencies({
    prepare: () => Promise.resolve(preparedOrder),
    saveAuthorization: () => Promise.resolve(false),
  }, { initialize: () => Promise.resolve(authorizationUrl) }))
  const response = await handler(request(customer))
  assert.equal(response.status, 409)
  assert.equal((await response.json()).authorizationUrl, undefined)
})

Deno.test('callback verification scopes reference to the checkout before contacting Paystack', async () => {
  const handler = verifyPaymentHandler(dependencies({
    get: (code, paymentReference) => {
      assert.deepEqual([code, paymentReference], [orderCode, reference])
      return Promise.resolve(null)
    },
  }, {}))
  assert.deepEqual(await (await handler(request({ orderCode, reference }))).json(), { state: 'failed' })
})

Deno.test('callback verification distinguishes pending, wrong amounts and verified payment', async () => {
  const transaction = { reference, amount: 45000, currency: 'ZAR', status: 'success' }
  const get = () => Promise.resolve(unconfirmedOrder)
  const pending = verifyPaymentHandler(dependencies({ get }, {
    verify: () => Promise.resolve({ ...transaction, status: 'pending' }),
  }))
  const wrongAmount = verifyPaymentHandler(dependencies({ get }, {
    verify: () => Promise.resolve({ ...transaction, amount: 1 }),
  }))
  const verified = verifyPaymentHandler(dependencies({
    get,
    applySuccess: () => Promise.resolve('duplicate'),
  }, { verify: () => Promise.resolve(transaction) }))

  assert.deepEqual(await (await pending(request({ orderCode, reference }))).json(), { state: 'pending' })
  assert.deepEqual(await (await wrongAmount(request({ orderCode, reference }))).json(), { state: 'failed' })
  assert.deepEqual(await (await verified(request({ orderCode, reference }))).json(), { state: 'paid' })
})

Deno.test('live checkout requires the seller mapping and routes to the configured subaccount', async () => {
  const blocked = createPaymentHandler({ ...dependencies({
    prepare: () => Promise.resolve(preparedOrder),
    releaseInitialization: () => Promise.resolve(true),
  }, {}), live: true })
  assert.equal((await blocked(request(customer))).status, 409)
  const routed = createPaymentHandler({ ...dependencies({
    prepare: () => Promise.resolve({ ...preparedOrder, live_subaccount: 'ACCT_Seller' }),
    saveAuthorization: () => Promise.resolve(true),
  }, {
    initialize: (input) => {
      assert.equal(input.subaccount, 'ACCT_Seller')
      return Promise.resolve(authorizationUrl)
    },
  }), live: true })
  assert.equal((await routed(request(customer))).status, 200)
})

Deno.test('protected test checkout does not send the seller split to Paystack', async () => {
  const buyerProtectionToken = 'a'.repeat(64)
  const handler = createPaymentHandler(dependencies({
    prepare: (details) => {
      assert.equal(details.buyerProtectionToken, buyerProtectionToken)
      return Promise.resolve({ ...preparedOrder, protected_checkout: true, test_subaccount: 'ACCT_Seller' })
    },
    saveAuthorization: () => Promise.resolve(true),
  }, {
    initialize: (input) => {
      assert.equal(input.subaccount, undefined)
      return Promise.resolve(authorizationUrl)
    },
  }))
  assert.equal((await handler(request({ ...customer, buyerProtectionToken }))).status, 200)
})

Deno.test('only the order owner can reopen a verified failed payment', async () => {
  const restart = request({ orderCode, action: 'restart' })
  restart.headers.set('Authorization', 'Bearer seller-token')
  const handler = verifyPaymentHandler(dependencies({
    authenticatedUser: () => Promise.resolve('seller'),
    get: (_code, providedReference) => {
      assert.equal(providedReference, null)
      return Promise.resolve({ ...unconfirmedOrder, merchant_id: 'seller', reference })
    },
    retire: (orderId, priorReference) => {
      assert.deepEqual([orderId, priorReference], ['order-id', reference])
      return Promise.resolve(true)
    },
  }, { verify: () => Promise.resolve({ reference, amount: 45000, currency: 'ZAR', status: 'failed' }) }))
  assert.deepEqual(await (await handler(restart)).json(), { state: 'ready' })
  assert.equal((await handler(request({ orderCode, action: 'restart' }))).status, 403)
})

Deno.test('a seller restart leaves a processing payment intact', async () => {
  const restart = request({ orderCode, action: 'restart' })
  restart.headers.set('Authorization', 'Bearer seller-token')
  const handler = verifyPaymentHandler(dependencies({
    authenticatedUser: () => Promise.resolve('seller'),
    get: () => Promise.resolve({ ...unconfirmedOrder, merchant_id: 'seller', reference }),
    retire: () => assert.fail('Cannot retire a pending transaction'),
  }, { verify: () => Promise.resolve({ reference, amount: 45000, currency: 'ZAR', status: 'pending' }) }))
  assert.deepEqual(await (await handler(restart)).json(), { state: 'pending' })
})
