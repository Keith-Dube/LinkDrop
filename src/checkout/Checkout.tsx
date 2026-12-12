import { Check, CircleAlert, Clock3, CreditCard, LockKeyhole, MessageCircle, Store, Truck } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { Brand } from '../components/Brand'
import { Loading, Notice } from '../components/Notice'
import { ThemeToggle } from '../components/theme'
import { formatZar } from '../lib/format'
import { startBuyerProtection } from '../lib/protection'
import { isConfigured, supabase } from '../lib/supabase'
import type { BuyerDetails, CheckoutSummary, DeliveryMethod } from '../lib/types'
import { normalizeWhatsappPhone, orderReceiptMessage, statusLabels, whatsappLink } from '../lib/whatsapp'
import { BuyerProtection } from './BuyerProtection'

type Verification = 'checking' | 'paid' | 'pending' | 'failed' | 'error'
type PaymentResponse = { authorizationUrl: string; reference: string }

function CheckoutFrame({ children }: { children: ReactNode }) {
  return (
    <div className="checkout-frame">
      <header className="checkout-top">
        <Brand />
        <div className="checkout-top-controls">
          <span className="checkout-security"><LockKeyhole size={16} aria-hidden="true" /> Secure checkout</span>
          <ThemeToggle />
        </div>
      </header>
      <main className="checkout-main">{children}</main>
    </div>
  )
}

export function PublicCheckout() {
  const { orderCode = '' } = useParams()
  return <CheckoutPage key={orderCode} orderCode={orderCode.toUpperCase()} />
}

function CheckoutPage({ orderCode }: { orderCode: string }) {
  const [params, setParams] = useSearchParams()
  const reference = params.get('reference') || params.get('trxref') || ''
  const [summary, setSummary] = useState<CheckoutSummary | null | undefined>(undefined)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [recheck, setRecheck] = useState(0)
  const [verification, setVerification] = useState<Verification>('checking')
  const [showForm, setShowForm] = useState(false)
  const canVerify = Boolean(!showForm && (reference || summary?.payment_started) && summary?.status === 'awaiting_payment')

  useEffect(() => {
    if (!isConfigured) return
    if (!/^LD-[0-9A-F]{16}$/.test(orderCode)) return
    let disposed = false
    void supabase.rpc('get_checkout', { p_order_code: orderCode }).then(({ data, error }) => {
      if (disposed) return
      if (error) setLoadError(true)
      else setSummary(data)
    })
    return () => { disposed = true }
  }, [orderCode, loadAttempt])

  useEffect(() => {
    if (!canVerify) return
    let disposed = false
    let timer: number | undefined

    async function verify(attempt: number) {
      const { data, error } = await supabase.functions.invoke<{ state: 'paid' | 'pending' | 'failed' | 'ready' }>('verify-paystack-payment', {
        body: { orderCode, reference },
      })
      if (disposed) return
      if (error || !data) {
        setVerification('error')
        return
      }
      if (data.state === 'ready') {
        setShowForm(true)
        return
      }
      setVerification(data.state)
      if (data.state === 'pending' && attempt < 5) {
        timer = window.setTimeout(() => void verify(attempt + 1), 3_000)
      }
    }

    void verify(1)
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [canVerify, orderCode, reference, recheck])

  if (!isConfigured) return <CheckoutFrame><CheckoutUnavailable message="Checkout is unavailable at the moment. Please contact your seller." /></CheckoutFrame>
  if (!/^LD-[0-9A-F]{16}$/.test(orderCode) || summary === null) {
    return <CheckoutFrame><CheckoutUnavailable message="Ask your seller to send you a new checkout link." /></CheckoutFrame>
  }
  if (loadError) return (
    <CheckoutFrame>
      <CheckoutUnavailable message="We couldn’t load your order. Please try again.">
        <button className="button button-primary" onClick={() => {
          setLoadError(false)
          setLoadAttempt((attempt) => attempt + 1)
        }}>Try again</button>
      </CheckoutUnavailable>
    </CheckoutFrame>
  )
  if (!summary) return <CheckoutFrame><Loading label="Loading your order…" /></CheckoutFrame>

  const protectedAfterPayment = summary.protection_state && summary.protection_state !== 'awaiting_payment'
  const isPaid = ['paid', 'dispatched', 'delivered'].includes(summary.status)
    || (canVerify && verification === 'paid') || (summary.status === 'cancelled' && protectedAfterPayment)

  return (
    <CheckoutFrame>
      <div className="checkout-heading">
        <span className="checkout-shop"><Store size={17} aria-hidden="true" />{summary.business_name}</span>
        <h1>{reference || summary.status !== 'awaiting_payment' ? 'Your order' : 'Complete your order'}</h1>
        <p>Order <span className="checkout-code">{summary.order_code}</span></p>
      </div>
      {isPaid ? (
        <PaymentCompleted summary={summary} />
      ) : summary.status === 'cancelled' ? (
        <CheckoutUnavailable title="Order cancelled" message="Contact the seller if you have a question about this order.">
          <SellerContact summary={summary} />
        </CheckoutUnavailable>
      ) : canVerify ? (
        <PaymentProgress state={verification} summary={summary} onRetry={() => {
          setVerification('checking')
          setRecheck((attempt) => attempt + 1)
        }} onReturn={() => {
          setVerification('checking')
          setShowForm(true)
          setParams({}, { replace: true })
        }} />
      ) : <PaymentForm summary={summary} />}
    </CheckoutFrame>
  )
}

function CheckoutUnavailable({ title = 'Checkout unavailable', message, children }: { title?: string; message: string; children?: ReactNode }) {
  return (
    <section className="checkout-state checkout-panel">
      <span className="checkout-state-icon"><CircleAlert size={26} aria-hidden="true" /></span>
      <h2>{title}</h2>
      <p>{message}</p>
      {children}
    </section>
  )
}

function SellerContact({ summary, pickup = false }: { summary: CheckoutSummary; pickup?: boolean }) {
  const subject = pickup ? 'I’d like to arrange pickup for' : 'I have a question about'
  const link = whatsappLink(summary.merchant_whatsapp_phone, `Hi! ${subject} order ${summary.order_code}.`)
  if (!link) return null
  return (
    <a className="text-button checkout-contact-link" href={link} target="_blank" rel="noreferrer">
      <MessageCircle size={16} aria-hidden="true" /> Contact seller on WhatsApp
    </a>
  )
}

function OrderSummary({ summary, deliveryFee }: { summary: CheckoutSummary; deliveryFee: number }) {
  return (
    <section className="checkout-panel order-summary" aria-labelledby="order-summary-title">
      <h2 id="order-summary-title">Order summary</h2>
      <ul className="summary-products">
        {summary.items?.length ? summary.items.map((item) => (
          <li key={item.product_id}>
            <div><strong>{item.product_name}</strong><span>Quantity {item.quantity}</span></div>
            <span>{formatZar(item.unit_price_cents * item.quantity)}</span>
          </li>
        )) : (
          <li>
            <div><strong>{summary.product_name}</strong><span>Quantity {summary.quantity}</span></div>
            <span>{formatZar(summary.subtotal_cents)}</span>
          </li>
        )}
      </ul>
      <dl>
        <div><dt>Subtotal</dt><dd>{formatZar(summary.subtotal_cents)}</dd></div>
        <div><dt>Delivery</dt><dd>{formatZar(deliveryFee)}</dd></div>
        <div className="summary-total"><dt>Total</dt><dd>{formatZar(summary.subtotal_cents + deliveryFee)}</dd></div>
      </dl>
    </section>
  )
}

const progressCopy = {
  checking: ['Checking your payment', 'We’re confirming the transaction with Paystack.'],
  pending: ['Payment pending', 'Paystack hasn’t confirmed the transaction yet. Bank payments can take a little longer.'],
  failed: ['Payment not confirmed', 'Paystack did not confirm a successful payment for this order. You can return to checkout.'],
  error: ['Couldn’t check payment', 'We couldn’t reach the verification service. Check again in a moment.'],
} satisfies Record<Exclude<Verification, 'paid'>, [string, string]>

function PaymentProgress({ state, summary, onRetry, onReturn }: {
  state: Verification
  summary: CheckoutSummary
  onRetry: () => void
  onReturn: () => void
}) {
  const progress = state === 'paid' ? progressCopy.checking : progressCopy[state]
  return (
    <div className="checkout-grid">
      <section className="checkout-panel checkout-state" aria-live="polite">
        <span className="checkout-state-icon"><Clock3 size={27} aria-hidden="true" /></span>
        <h2>{progress[0]}</h2>
        <p>{progress[1]}</p>
        {state === 'checking' ? <Loading label="Verifying payment…" /> :
          state === 'failed' ? <>
            <button className="button button-primary" onClick={onReturn}>Return to checkout</button>
            <SellerContact summary={summary} />
          </> : <>
            <button className="button button-primary" onClick={onRetry}>Check payment status</button>
            {summary.payment_started && <button className="button button-secondary" onClick={onReturn}>Reopen checkout</button>}
          </>}
      </section>
      <OrderSummary summary={summary} deliveryFee={summary.delivery_fee_cents} />
    </div>
  )
}

function PaymentCompleted({ summary }: { summary: CheckoutSummary }) {
  const message = orderReceiptMessage(summary.order_code, summary.total_cents)
  const receiptLink = whatsappLink(summary.merchant_whatsapp_phone, message)
  return (
    <div className="checkout-grid">
      <section className="checkout-panel checkout-state">
        <span className="checkout-state-icon checkout-state-paid"><Check size={29} aria-hidden="true" /></span>
        <h2>Payment confirmed</h2>
        <p>{summary.protection_state ? 'Paystack confirmed this test payment.' : `${summary.business_name} has received your payment.`}</p>
        {summary.delivery_method === "pickup" && summary.pickup_instructions && (
          <p style={{ whiteSpace: "pre-wrap" }}>{summary.pickup_instructions}</p>
        )}
        {['dispatched', 'delivered'].includes(summary.status) && <p>Order status <strong>{statusLabels[summary.status]}</strong></p>}
        {summary.protection_state && <BuyerProtection key={summary.protection_state} summary={summary} />}
        {receiptLink && <a className="button button-whatsapp" href={receiptLink} target="_blank" rel="noreferrer">
          <MessageCircle size={18} aria-hidden="true" /> Share receipt on WhatsApp
        </a>}
      </section>
      <OrderSummary summary={summary} deliveryFee={summary.delivery_fee_cents} />
    </div>
  )
}

async function paymentError(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError && error.context instanceof Response) {
    try {
      const body: unknown = await error.context.json()
      if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') return body.error
    } catch {
      // The gateway can return a response without a JSON body.
    }
  }
  return 'Could not start payment. Please try again.'
}

function PaymentForm({ summary }: { summary: CheckoutSummary }) {
  const [method, setMethod] = useState<DeliveryMethod>(summary.delivery_method ?? 'delivery')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const deliveryFee = method === 'delivery' ? summary.quoted_delivery_fee_cents : 0
  const payable = summary.subtotal_cents + deliveryFee >= 100

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !payable) return
    const form = new FormData(event.currentTarget)
    const read = (name: string) => String(form.get(name) ?? '').trim()
    const buyerName = read('name')
    const buyerPhone = normalizeWhatsappPhone(read('phone'))
    const deliveryAddress = read('address')
    if (!buyerName) return setError('Enter your full name.')
    if (!buyerPhone) return setError('Enter a valid phone number, for example 082 123 4567.')
    if (method === 'delivery' && !deliveryAddress) return setError('Enter your address or delivery notes.')
    const buyerProtectionToken = summary.protection_state ? startBuyerProtection(summary.order_code) : null
    if (summary.protection_state && !buyerProtectionToken) {
      return setError('Enable browser storage to use this protected test checkout.')
    }
    setError('')
    setBusy(true)
    const body: BuyerDetails & { orderCode: string } = {
      orderCode: summary.order_code,
      buyerName,
      buyerEmail: read('email'),
      buyerPhone,
      deliveryMethod: method,
      ...(method === 'delivery' ? { deliveryAddress } : {}),
    }
    const { data, error: startError } = await supabase.functions.invoke<PaymentResponse>('create-paystack-payment', {
      body: { ...body, ...(buyerProtectionToken ? { buyerProtectionToken } : {}) },
    })
    if (startError || !data?.authorizationUrl) {
      setError(await paymentError(startError))
      setBusy(false)
      return
    }
    window.location.assign(data.authorizationUrl)
  }

  return (
    <div className="checkout-grid checkout-form-grid">
      <OrderSummary summary={summary} deliveryFee={deliveryFee} />
      <form className="checkout-panel checkout-form" onSubmit={submit}>
        <h2>Your details</h2>
        {summary.protection_state && <Notice>
          <strong>Buyer protection test</strong>
          <p>Use this browser to confirm receipt or report a problem after payment. Releases and refunds are simulated.</p>
          {summary.promised_condition && <p className="protection-condition"><strong>Promised condition</strong><br />{summary.promised_condition}</p>}
        </Notice>}
        {summary.payment_started && <Notice>Checkout has already started. Enter the same details to reopen Paystack.</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        <label className="field"><span>Full name</span>
          <input name="name" autoComplete="name" maxLength={100} placeholder="Name and surname" required />
        </label>
        <div className="checkout-contact">
          <label className="field"><span>WhatsApp number</span>
            <input name="phone" type="tel" autoComplete="tel" maxLength={40} placeholder="082 123 4567" required />
          </label>
          <label className="field"><span>Email address</span>
            <input name="email" type="email" autoComplete="email" maxLength={254} placeholder="you@example.co.za" required />
          </label>
        </div>
        <fieldset className="checkout-fulfilment">
          <legend>How would you like to get your order?</legend>
          <div className="checkout-options">
            <label className="checkout-option">
              <input type="radio" name="method" value="delivery" checked={method === 'delivery'} onChange={() => setMethod('delivery')} />
              <Truck size={20} aria-hidden="true" /><span><strong>Delivery</strong><small>{formatZar(summary.quoted_delivery_fee_cents)}</small></span>
            </label>
            <label className="checkout-option">
              <input type="radio" name="method" value="pickup" checked={method === 'pickup'} onChange={() => setMethod('pickup')} />
              <Store size={20} aria-hidden="true" /><span><strong>Pickup</strong><small>Free</small></span>
            </label>
          </div>
        </fieldset>
        {method === 'delivery' ? (
          <label className="field"><span>Delivery address and notes</span>
            <textarea name="address" autoComplete="street-address" maxLength={500}
              placeholder="Street address, suburb, town and any drop-off instructions" rows={3} required />
          </label>
        ) : <div className="checkout-pickup-note">
          <p style={{ whiteSpace: "pre-wrap" }}>{summary.pickup_instructions || "Arrange the pickup time and location with the seller."}</p>
          <SellerContact summary={summary} pickup />
        </div>}
        {!payable && <Notice>Paystack requires an order total of at least {formatZar(100)}. Contact the seller to arrange this order.</Notice>}
        <button className="button button-primary checkout-pay" type="submit" disabled={busy || !payable}>
          <CreditCard size={20} aria-hidden="true" />{busy ? 'Opening Paystack…' : 'Pay with Paystack'}
          <span>{formatZar(summary.subtotal_cents + deliveryFee)}</span>
        </button>
        <div className="checkout-payment-note"><LockKeyhole size={14} aria-hidden="true" /> Secure card and instant EFT payments</div>
      </form>
    </div>
  )
}
