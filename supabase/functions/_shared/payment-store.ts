export interface BuyerDetails {
  orderCode: string
  buyerName: string
  buyerEmail: string
  buyerPhone: string
  deliveryMethod: 'delivery' | 'pickup'
  deliveryAddress: string | null
  buyerProtectionToken?: string
}

interface PreparedPayment {
  order_id: string
  total_cents: number
  paystack_reference: string
  authorization_url: string | null
  claimed: boolean
  test_subaccount?: string | null
  live_subaccount?: string | null
  protected_checkout?: boolean
}

interface PaymentOrder {
  merchant_id?: string
  reference?: string
  order_id: string
  total_cents: number
  status: 'awaiting_payment' | 'paid' | 'dispatched' | 'delivered' | 'cancelled'
  paid_at: string | null
}

export interface PaymentSuccess {
  reference: string
  amount: number
  currency: string
}

export type ApplyResult = 'paid' | 'duplicate' | 'already_paid' | 'mismatch' | 'not_found' | 'invalid_state'

export interface PaymentStore {
  prepare(details: BuyerDetails): Promise<PreparedPayment>
  saveAuthorization(orderId: string, reference: string, url: string): Promise<boolean>
  releaseInitialization(orderId: string, reference: string): Promise<boolean>
  authenticatedUser?(authorization: string): Promise<string | null>
  retire?(orderId: string, reference: string): Promise<boolean>
  get(orderCode: string, reference: string | null): Promise<PaymentOrder | null>
  applySuccess(payment: PaymentSuccess): Promise<ApplyResult>
}

type PaymentRpc = {
  prepare_checkout_payment: {
    args: {
      p_order_code: string
      p_buyer_name: string
      p_buyer_email: string
      p_buyer_phone: string
      p_delivery_method: BuyerDetails['deliveryMethod']
      p_delivery_address: string | null
      p_buyer_token: string | null
      p_test_mode: boolean
    }
    result: PreparedPayment
  }
  save_paystack_authorization: {
    args: { p_order_id: string; p_reference: string; p_authorization_url: string }
    result: boolean
  }
  release_paystack_initialization: {
    args: { p_order_id: string; p_reference: string }
    result: boolean
  }
  retire_failed_paystack_attempt: {
    args: { p_order_id: string; p_reference: string }
    result: boolean
  }
  get_paystack_order: {
    args: { p_order_code: string; p_reference: string | null }
    result: PaymentOrder | null
  }
  apply_paystack_success: {
    args: { p_reference: string; p_amount_cents: number; p_currency: string }
    result: ApplyResult
  }
}

export class PaymentStoreError extends Error {}

export function paymentStore(url: string, key: string, testMode: boolean): PaymentStore {
  const headers = new Headers({ apikey: key, 'Content-Type': 'application/json' })
  if (!key.startsWith('sb_secret_')) headers.set('Authorization', `Bearer ${key}`)

  async function rpc<Name extends keyof PaymentRpc>(
    name: Name,
    body: PaymentRpc[Name]['args'],
  ): Promise<PaymentRpc[Name]['result']> {
    const response = await fetch(new URL(`/rest/v1/rpc/${name}`, url), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })

    if (!response.ok) {
      const error: unknown = await response.json().catch(() => null)
      const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message
        : 'Payment storage request failed'
      throw new PaymentStoreError(message)
    }

    return await response.json() as PaymentRpc[Name]['result']
  }

  return {
    prepare: (details) =>
      rpc('prepare_checkout_payment', {
        p_order_code: details.orderCode,
        p_buyer_name: details.buyerName,
        p_buyer_email: details.buyerEmail,
        p_buyer_phone: details.buyerPhone,
        p_delivery_method: details.deliveryMethod,
        p_delivery_address: details.deliveryAddress,
        p_buyer_token: details.buyerProtectionToken ?? null,
        p_test_mode: testMode,
      }),
    saveAuthorization: (orderId, reference, authorizationUrl) =>
      rpc('save_paystack_authorization', {
        p_order_id: orderId,
        p_reference: reference,
        p_authorization_url: authorizationUrl,
      }),
    releaseInitialization: (orderId, reference) =>
      rpc('release_paystack_initialization', {
        p_order_id: orderId,
        p_reference: reference,
      }),
    async authenticatedUser(authorization) {
      if (!authorization.startsWith('Bearer ')) return null
      const response = await fetch(new URL('/auth/v1/user', url), {
        headers: { apikey: key, Authorization: authorization },
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      })
      if (!response.ok) return null
      const data: unknown = await response.json()
      return data && typeof data === 'object' && 'id' in data && typeof data.id === 'string' ? data.id : null
    },
    retire: (orderId, reference) => rpc('retire_failed_paystack_attempt', {
      p_order_id: orderId, p_reference: reference,
    }),
    get: (orderCode, reference) => rpc('get_paystack_order', { p_order_code: orderCode, p_reference: reference }),
    applySuccess: (payment) =>
      rpc('apply_paystack_success', {
        p_reference: payment.reference,
        p_amount_cents: payment.amount,
        p_currency: payment.currency,
      }),
  }
}
