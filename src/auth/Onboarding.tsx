import { useState } from 'react'
import type { FormEvent } from 'react'
import { AuthFrame } from '../components/AuthFrame'
import { Notice } from '../components/Notice'
import { parseZar } from '../lib/format'
import { supabase } from '../lib/supabase'
import type { Merchant } from '../lib/types'
import { normalizeWhatsappPhone } from '../lib/whatsapp'

function toSlug(value: string) {
  return value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 63).replace(/-$/, '')
}

export function Onboarding({ userId, onComplete }: { userId: string; onComplete: (merchant: Merchant) => void }) {
  const [business, setBusiness] = useState('')
  const [slug, setSlug] = useState('')
  const [editedSlug, setEditedSlug] = useState(false)
  const [phone, setPhone] = useState('')
  const [fee, setFee] = useState('0.00')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const normalized = normalizeWhatsappPhone(phone)
    const cents = parseZar(fee)
    if (!business.trim()) return setError('Enter your business name.')
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length < 3) {
      return setError('Use a shop handle of 3–63 lowercase letters, numbers or single hyphens.')
    }
    if (!normalized) return setError('Enter a valid WhatsApp number, for example 082 123 4567.')
    if (cents === null) return setError('Enter a valid delivery fee in rand.')

    setSaving(true)
    const { data, error: saveError } = await supabase.from('merchants').insert({
      id: userId,
      business_name: business.trim(),
      slug,
      whatsapp_phone: normalized,
      default_delivery_fee_cents: cents,
    }).select().single()
    setSaving(false)
    if (saveError) {
      if (saveError.code === '23505') {
        const existing = await supabase.from('merchants').select('*').eq('id', userId).maybeSingle()
        if (existing.data) return onComplete(existing.data)
        setError('That shop handle is already taken. Try another.')
      } else {
        setError('Could not save your shop. Please try again.')
      }
    } else {
      onComplete(data)
    }
  }

  return (
    <AuthFrame>
      <div className="auth-card onboarding-card">
        <header className="auth-heading">
          <span className="auth-intro">Seller setup</span>
          <h1>Set up your shop</h1>
          <p>These details appear on the checkout links you share.</p>
        </header>
        {error && <Notice tone="error">{error}</Notice>}
        <form className="auth-form" onSubmit={submit}>
          <label className="field"><span>Business name</span>
            <input name="business_name" autoComplete="organization" value={business} maxLength={100}
              placeholder="e.g. Suki Studio" required onChange={(event) => {
                setBusiness(event.target.value)
                if (!editedSlug) setSlug(toSlug(event.target.value))
              }} />
          </label>
          <label className="field"><span>Shop handle</span>
            <input name="slug" autoCapitalize="off" spellCheck={false} value={slug} minLength={3} maxLength={63}
              placeholder="e.g. suki-studio" required onChange={(event) => {
                setEditedSlug(true)
                setSlug(event.target.value.toLowerCase())
              }} />
          </label>
          <label className="field"><span>WhatsApp number</span>
            <input name="whatsapp" type="tel" autoComplete="tel" value={phone} placeholder="082 123 4567"
              required onChange={(event) => setPhone(event.target.value)} />
          </label>
          <label className="field"><span>Default delivery fee</span>
            <div className="input-with-icon"><span aria-hidden="true">R</span>
              <input name="delivery_fee" inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} required />
            </div>
          </label>
          <button className="button button-primary" type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Open seller dashboard'}
          </button>
          <button type="button" className="text-button" disabled={saving} onClick={async () => {
            const { error: signOutError } = await supabase.auth.signOut()
            if (signOutError) setError('Could not sign out. Please try again.')
          }}>Sign out</button>
        </form>
      </div>
    </AuthFrame>
  )
}
