import type { Order, ProtectionState } from './types'

export const protectionLabels: Record<ProtectionState, string> = {
  awaiting_payment: 'Protection test awaiting payment',
  pending_receipt: 'Test payment confirmed · awaiting buyer',
  review: 'Manual review required',
  released: 'Simulated release recorded',
  refunded: 'Simulated refund recorded',
}

export function sellerProtectionState(order: Order): ProtectionState | null {
  if (order.protection_state === 'pending_receipt' &&
      (order.payment_review_required ||
        (order.protection_review_after && Date.parse(order.protection_review_after) <= Date.now()))) return 'review'
  return order.protection_state ?? null
}

export function readBuyerProtectionToken(orderCode: string) {
  try {
    return localStorage.getItem(`linkdrop-protection-${orderCode}`)
  } catch {
    return null
  }
}

export function startBuyerProtection(orderCode: string) {
  const saved = readBuyerProtectionToken(orderCode)
  if (saved) return saved
  try {
    const bytes = crypto.getRandomValues(new Uint8Array(32))
    const token = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    localStorage.setItem(`linkdrop-protection-${orderCode}`, token)
    return token
  } catch {
    return null
  }
}
