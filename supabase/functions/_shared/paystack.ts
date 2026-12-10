import { isRecord } from './http.ts'
import type { PaymentSuccess } from './payment-store.ts'

export const paystackReferencePattern = /^[A-Za-z0-9.=-]{1,128}$/

interface PaystackTransaction extends PaymentSuccess {
  status: string
}

export interface PaystackClient {
  initialize(input: { amount: number; callbackUrl: string; email: string; reference: string; subaccount?: string }): Promise<string>
  verify(reference: string): Promise<PaystackTransaction | null>
}

export function isPaystackCheckoutUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.origin === 'https://checkout.paystack.com' && !url.username && !url.password && url.pathname.length > 1
  } catch {
    return false
  }
}

export function parsePaystackTransaction(value: unknown): PaystackTransaction | null {
  if (
    !isRecord(value) || typeof value.reference !== 'string' || !paystackReferencePattern.test(value.reference) ||
    typeof value.amount !== 'number' || !Number.isSafeInteger(value.amount) || value.amount <= 0 ||
    typeof value.currency !== 'string' || value.currency.length !== 3 || typeof value.status !== 'string'
  ) return null

  return { reference: value.reference, amount: value.amount, currency: value.currency, status: value.status }
}

export function paystackClient(secret: string): PaystackClient {
  async function request(path: string, body?: object): Promise<unknown> {
    const response = await fetch(`https://api.paystack.co/transaction/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status === 404 && !body) return null
    if (!response.ok) throw new Error(`Paystack responded with HTTP ${response.status}`)
    const result: unknown = await response.json()
    if (!isRecord(result) || result.status !== true) throw new Error('Invalid Paystack response')
    return result.data
  }

  return {
    async initialize({ amount, callbackUrl, email, reference, subaccount }) {
      const data = await request('initialize', {
        amount,
        callback_url: callbackUrl,
        channels: ['card', 'eft'],
        currency: 'ZAR',
        email,
        ...(subaccount ? { subaccount, bearer: 'subaccount' } : {}),
        reference,
      })
      if (!isRecord(data) || data.reference !== reference || !isPaystackCheckoutUrl(data.authorization_url)) {
        throw new Error('Invalid Paystack checkout response')
      }
      return data.authorization_url
    },
    async verify(reference) {
      const data = await request(`verify/${encodeURIComponent(reference)}`)
      if (data === null) return null
      const transaction = parsePaystackTransaction(data)
      if (!transaction || transaction.reference !== reference) throw new Error('Invalid Paystack verification response')
      return transaction
    },
  }
}
