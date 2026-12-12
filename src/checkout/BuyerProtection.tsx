import { useState, type FormEvent } from 'react'
import { Notice } from '../components/Notice'
import { protectionLabels, readBuyerProtectionToken } from '../lib/protection'
import { supabase } from '../lib/supabase'
import type { CheckoutSummary, ProtectionState } from '../lib/types'

export function BuyerProtection({ summary }: { summary: CheckoutSummary }) {
  const [state, setState] = useState<ProtectionState | null>(
    summary.protection_state === 'awaiting_payment' ? 'pending_receipt' : summary.protection_state ?? null,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const token = readBuyerProtectionToken(summary.order_code)

  async function respond(action: 'confirm' | 'report', issue?: string) {
    if (!token || busy) return
    setError('')
    setBusy(true)
    const result = await supabase.rpc('respond_to_protected_order', {
      p_order_code: summary.order_code,
      p_buyer_token: token,
      p_action: action,
      ...(issue ? { p_issue: issue } : {}),
    })
    setBusy(false)
    if (result.error || !result.data) {
      setError('Could not save your response. Refresh to see the latest order status, then try again.')
      return
    }
    setState(result.data)
    setConfirming(false)
  }

  function report(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const issue = new FormData(event.currentTarget).get('issue')
    if (typeof issue === 'string' && issue) void respond('report', issue)
  }

  if (!state) return null
  return (
    <div className="buyer-protection">
      <h3>{protectionLabels[state]}</h3>
      <p>Buyer protection test. Releases and refunds are simulated.</p>
      {summary.promised_condition && <p className="protection-condition"><strong>Promised condition</strong><br />{summary.promised_condition}</p>}
      {error && <Notice tone="error">{error}</Notice>}
      {state === 'review' && <p>A LinkDrop administrator will review the order.</p>}
      {state === 'pending_receipt' && (!token
        ? <p>Use the browser where you started payment to confirm receipt or report an issue.</p>
        : <>
          {summary.status === 'delivered' ? (
            confirming ? <div className="protection-actions">
              <p>Confirm only if you received everything in the promised condition.</p>
              <button className="button button-primary" type="button" disabled={busy} onClick={() => void respond('confirm')}>Confirm and record test release</button>
              <button className="button button-secondary" type="button" disabled={busy} onClick={() => setConfirming(false)}>Back</button>
            </div> : <button className="button button-primary" type="button" disabled={busy} onClick={() => setConfirming(true)}>Confirm receipt</button>
          ) : <p>Receipt confirmation opens after the seller marks this order delivered.</p>}
          {!confirming && <form className="protection-actions" onSubmit={report}>
            <label className="field">
              <span>Report an issue</span>
              <select name="issue" defaultValue="" required disabled={busy}>
                <option value="" disabled>Select an issue</option>
                <option value="not_received">Order not received</option>
                <option value="damaged">Item arrived damaged</option>
                <option value="not_as_described">Item differed from the description</option>
              </select>
            </label>
            <button type="submit" className="button button-secondary" disabled={busy}>Send for manual review</button>
          </form>}
        </>)}
    </div>
  )
}
