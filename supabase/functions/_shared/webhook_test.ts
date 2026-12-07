import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { paystackWebhookHandler } from './webhook.ts'

const secret = 'test-paystack-secret'
const successEvent = `{ "event": "charge.success", "data": {
  "reference": "ld-payment-1", "currency": "ZAR", "amount": 45000, "status": "success"
} }`

function sign(body: string): string {
  return createHmac('sha512', secret).update(body).digest('hex')
}

function eventRequest(body: string, signature = sign(body)): Request {
  return new Request('https://app.example/functions/v1/paystack-webhook', {
    method: 'POST',
    headers: { 'x-paystack-signature': signature },
    body,
  })
}

Deno.test('rejects changed or malformed signatures before processing the event', async () => {
  const handler = paystackWebhookHandler(secret, {
    applySuccess: () => assert.fail('Unauthenticated event was processed'),
  })
  const tampered = eventRequest(`${successEvent}\n`, sign(successEvent))
  assert.equal((await handler(tampered)).status, 401)
  assert.equal((await handler(eventRequest(successEvent, '00'))).status, 401)
  assert.equal((await handler(eventRequest(successEvent, ''))).status, 401)
})

Deno.test('authenticates the raw event bytes and accepts duplicate database outcomes', async () => {
  let invocations = 0
  const handler = paystackWebhookHandler(secret, {
    applySuccess: (payment) => {
      assert.equal(payment.reference, 'ld-payment-1')
      assert.equal(payment.amount, 45000)
      assert.equal(payment.currency, 'ZAR')
      invocations++
      return Promise.resolve(invocations === 1 ? 'paid' : 'duplicate')
    },
  })
  assert.equal((await handler(eventRequest(successEvent))).status, 200)
  assert.equal((await handler(eventRequest(successEvent))).status, 200)
  assert.equal(invocations, 2)
})

Deno.test('acknowledges unrelated events and rejects malformed signed charge data', async () => {
  const handler = paystackWebhookHandler(secret, { applySuccess: () => assert.fail('Invalid event was processed') })
  assert.equal((await handler(eventRequest('{"event":"refund.processed"}'))).status, 200)
  assert.equal((await handler(eventRequest(successEvent.replace('45000', '"45000"')))).status, 400)
  assert.equal((await handler(eventRequest('{'))).status, 400)
})

Deno.test('allows provider retry when payment persistence fails', async () => {
  const handler = paystackWebhookHandler(secret, {
    applySuccess: () => Promise.reject(new Error('Database unavailable')),
  })
  assert.equal((await handler(eventRequest(successEvent))).status, 500)
})
