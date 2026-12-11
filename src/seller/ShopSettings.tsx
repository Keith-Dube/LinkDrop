import { useState, type FormEvent } from 'react'
import { Notice } from '../components/Notice'
import { parseZar } from '../lib/format'
import { supabase } from '../lib/supabase'
import type { Merchant } from '../lib/types'
import { normalizeWhatsappPhone } from '../lib/whatsapp'
import './seller.css'

export function ShopSettings({ merchant, onSaved }: { merchant: Merchant; onSaved: (shop: Merchant) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSaved(false)
    const values = new FormData(event.currentTarget)
    const businessName = String(values.get('business') ?? '').trim()
    const phone = normalizeWhatsappPhone(String(values.get('phone') ?? ''))
    const fee = parseZar(String(values.get('fee') ?? ''))
    const pickup = String(values.get('pickup') ?? '').trim()
    if (!businessName || !phone || fee === null) {
      setError('Enter a business name, valid WhatsApp number and delivery fee in rand.')
      return
    }
    setBusy(true)
    const result = await supabase.from('merchants').update({
      business_name: businessName,
      whatsapp_phone: phone,
      default_delivery_fee_cents: fee,
      pickup_instructions: pickup || null,
    }).eq('id', merchant.id).select().single()
    setBusy(false)
    if (result.error) setError('Could not save your shop settings. Try again.')
    else {
      onSaved(result.data)
      setSaved(true)
    }
  }

  return (
    <div className="seller-page">
      <header className="seller-page-heading"><h1>Shop settings</h1></header>
      <form className="seller-settings" onSubmit={save} onChange={() => setSaved(false)}>
        <section className="seller-settings-section" aria-labelledby="shop-details">
          <h2 id="shop-details">Shop details</h2>
          <div className="seller-settings-fields">
            <label className="field"><span>Business name</span><input name="business" required maxLength={100} defaultValue={merchant.business_name} /></label>
            <label className="field"><span>WhatsApp number</span><input name="phone" required type="tel" autoComplete="tel" defaultValue={merchant.whatsapp_phone} /></label>
          </div>
        </section>
        <section className="seller-settings-section" aria-labelledby="fulfilment-details">
          <h2 id="fulfilment-details">Delivery and pickup</h2>
          <div className="seller-settings-fields">
            <label className="field"><span>Default delivery fee (ZAR)</span><input name="fee" required inputMode="decimal" defaultValue={(merchant.default_delivery_fee_cents / 100).toFixed(2)} /></label>
            <label className="field">
              <span>Pickup instructions</span>
              <textarea name="pickup" maxLength={500} rows={4} defaultValue={merchant.pickup_instructions ?? ''} placeholder="Collection location, hours and how to arrange a pickup" aria-describedby="pickup-instructions-hint" />
              <small id="pickup-instructions-hint">Buyers who choose pickup can see these instructions.</small>
            </label>
          </div>
        </section>
        <footer className="seller-settings-footer">
          {error && <Notice tone="error">{error}</Notice>}
          {saved && <Notice tone="success">Shop settings saved.</Notice>}
          <button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
        </footer>
      </form>
    </div>
  )
}
