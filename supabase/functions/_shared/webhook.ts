import { isRecord, json } from './http.ts'
import type { PaymentStore } from './payment-store.ts'
import { parsePaystackTransaction } from './paystack.ts'

export async function validPaystackSignature(
  body: ArrayBuffer,
  signature: string | null,
  secret: string,
): Promise<boolean> {
  if (!signature || !/^[0-9a-f]{128}$/.test(signature)) return false
  const mac = new Uint8Array(64)
  for (let i = 0; i < mac.length; i++) {
    mac[i] = Number.parseInt(signature.slice(i * 2, i * 2 + 2), 16)
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    {
      name: 'HMAC',
      hash: 'SHA-512',
    },
    false,
    ['verify'],
  )
  return await crypto.subtle.verify('HMAC', key, mac, body)
}

export function paystackWebhookHandler(secret: string, store: Pick<PaymentStore, 'applySuccess'>) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)

    try {
      const raw = await request.arrayBuffer()
      if (!await validPaystackSignature(raw, request.headers.get('x-paystack-signature'), secret)) {
        return json({ error: 'Invalid webhook signature.' }, 401)
      }

      let event: unknown
      try {
        event = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
      } catch {
        return json({ error: 'Invalid webhook JSON.' }, 400)
      }

      if (!isRecord(event) || typeof event.event !== 'string') return json({ error: 'Invalid webhook event.' }, 400)
      if (event.event !== 'charge.success') return json({ received: true })
      const payment = parsePaystackTransaction(event.data)
      if (!payment || payment.status !== 'success') return json({ error: 'Invalid charge data.' }, 400)

      const outcome = await store.applySuccess(payment)
      if (outcome === 'mismatch' || outcome === 'invalid_state') {
        console.error('Paystack charge requires reconciliation', outcome, payment.reference)
      }
      return json({ received: true })
    } catch {
      console.error('Could not process Paystack webhook; awaiting provider retry')
      return json({ error: 'Could not process the webhook.' }, 500)
    }
  }
}
