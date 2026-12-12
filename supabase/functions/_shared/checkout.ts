import { isRecord, json, readJson, withBrowserCors } from './http.ts'
import { type BuyerDetails, type PaymentStore, PaymentStoreError } from './payment-store.ts'
import { isPaystackCheckoutUrl, type PaystackClient, paystackReferencePattern } from './paystack.ts'
import { normalizeWhatsappPhone } from './phone.ts'

const orderCodePattern = /^LD-[0-9A-F]{16}$/
const checkoutErrors: Record<string, { status: number; message: string }> = {
  checkout_not_found: { status: 404, message: 'Checkout link not found.' },
  checkout_not_open: { status: 409, message: 'This order is no longer open for payment.' },
  checkout_unavailable: { status: 409, message: 'This item is no longer available in the requested quantity.' },
  checkout_invalid_details: { status: 400, message: 'Check your contact and delivery details.' },
  checkout_details_locked: {
    status: 409,
    message: 'A payment is already set up. Enter the same details or contact the seller.',
  },
  checkout_amount_below_minimum: { status: 400, message: 'The order total is below Paystack’s minimum charge.' },
  protection_test_only: { status: 409, message: 'This protected checkout is available in test mode only.' },
  protection_browser_required: { status: 409, message: 'Use the same browser where this protected checkout started.' },
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function buyerDetails(body: unknown): BuyerDetails | null {
  if (!isRecord(body)) return null
  const orderCode = text(body.orderCode).toUpperCase()
  const buyerName = text(body.buyerName)
  const buyerEmail = text(body.buyerEmail).toLowerCase()
  const buyerPhone = normalizeWhatsappPhone(text(body.buyerPhone))
  const deliveryMethod = body.deliveryMethod
  const deliveryAddress = deliveryMethod === 'delivery' ? text(body.deliveryAddress) : null
  const buyerProtectionToken = text(body.buyerProtectionToken)

  if (
    !orderCodePattern.test(orderCode) || !buyerName || [...buyerName].length > 100 ||
    buyerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail) ||
    !buyerPhone ||
    (deliveryMethod !== 'delivery' && deliveryMethod !== 'pickup') ||
    (deliveryAddress !== null && (!deliveryAddress || [...deliveryAddress].length > 500))
  ) return null

  return { orderCode, buyerName, buyerEmail, buyerPhone, deliveryMethod, deliveryAddress,
    ...(buyerProtectionToken ? { buyerProtectionToken } : {}),
  }
}

interface Dependencies {
  appOrigin: string
  live?: boolean
  store: PaymentStore
  paystack: PaystackClient
}

export function createPaymentHandler({ appOrigin, store, paystack, live }: Dependencies) {
  return withBrowserCors(appOrigin, async (request) => {
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
    const details = buyerDetails(await readJson(request))
    if (!details) return json({ error: 'Check your contact and delivery details.' }, 400)

    const order = await store.prepare(details).catch((error: unknown) => {
      if (error instanceof PaymentStoreError && Object.hasOwn(checkoutErrors, error.message)) {
        return checkoutErrors[error.message]
      }
      throw error
    })
    if ('message' in order) return json({ error: order.message }, order.status)

    const { order_id: orderId, paystack_reference: reference } = order
    const subaccount = order.protected_checkout ? null : live ? order.live_subaccount : order.test_subaccount
    if (live && !subaccount) {
      if (order.claimed) await store.releaseInitialization(orderId, reference)
      return json({ error: 'This shop is still setting up payouts. Contact the seller.' }, 409)
    }

    if (isPaystackCheckoutUrl(order.authorization_url)) {
      return json({ authorizationUrl: order.authorization_url, reference })
    }
    if (!order.claimed) return json({ error: 'A payment is being prepared. Please try again in a moment.' }, 409)

    let authorizationUrl: string
    try {
      authorizationUrl = await paystack.initialize({
        amount: order.total_cents,
        callbackUrl: new URL(`/pay/${encodeURIComponent(details.orderCode)}`, appOrigin).href,
        email: details.buyerEmail,
        reference,
        ...(subaccount ? { subaccount } : {}),
      })
    } catch {
      // The provider URL has never left the server, so a retry can use a fresh reference.
      await store.releaseInitialization(orderId, reference).catch(() => {
        console.error('Could not release the payment initialization claim')
      })
      return json({ error: 'Paystack checkout is temporarily unavailable. Please try again.' }, 502)
    }

    if (!await store.saveAuthorization(orderId, reference, authorizationUrl)) {
      return json({ error: 'This payment request changed. Refresh the checkout page and try again.' }, 409)
    }
    return json({ authorizationUrl, reference })
  })
}

export function verifyPaymentHandler({ appOrigin, store, paystack }: Dependencies) {
  return withBrowserCors(appOrigin, async (request) => {
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
    const body = await readJson(request)
    const orderCode = isRecord(body) ? text(body.orderCode).toUpperCase() : ''
    const requestedReference = isRecord(body) ? text(body.reference) : ''
    const restart = isRecord(body) && body.action === 'restart'
    if (!orderCodePattern.test(orderCode) || (requestedReference && !paystackReferencePattern.test(requestedReference))) {
      return json({ error: 'Check your payment reference.' }, 400)
    }

    const order = await store.get(orderCode, requestedReference || null)
    if (restart) {
      const authorization = request.headers.get('Authorization')
      const user = authorization && await store.authenticatedUser?.(authorization)
      if (!user || order?.merchant_id !== user) return json({ error: 'Order unavailable.' }, 403)
    }
    if (!order) return json({ state: requestedReference ? 'failed' : 'ready' })
    if (order.paid_at) return json({ state: 'paid' })
    if (order.status === 'cancelled') return json({ state: 'failed' })

    const reference = order.reference || requestedReference
    if (!reference) return json({ state: 'pending' })
    const transaction = await paystack.verify(reference).catch(() => null)
    if (!transaction) return json({ state: 'pending' })
    if (transaction.amount !== order.total_cents || transaction.currency !== 'ZAR') {
      console.error('Paystack verification amount or currency disagrees with checkout')
      return json({ state: 'failed' })
    }
    if (transaction.status === 'failed' || transaction.status === 'abandoned') {
      if (restart && store.retire && await store.retire(order.order_id, reference)) return json({ state: 'ready' })
      return json({ state: 'failed' })
    }
    if (transaction.status === 'reversed') return json({ state: 'failed' })
    if (transaction.status !== 'success') return json({ state: 'pending' })

    const outcome = await store.applySuccess(transaction)
    if (outcome === 'paid' || outcome === 'duplicate' || outcome === 'already_paid') return json({ state: 'paid' })
    return json({ state: 'failed' })
  })
}
