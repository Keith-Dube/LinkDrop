import { normalizeWhatsappPhone } from '../../supabase/functions/_shared/phone'
import { formatZar } from './format'
import type { Order, OrderStatus } from './types'

export { normalizeWhatsappPhone }

export const statusLabels: Record<OrderStatus, string> = {
  awaiting_payment: 'Awaiting payment',
  paid: 'Paid',
  dispatched: 'Dispatched',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
}

export function whatsappLink(phone: string | null, message: string): string | null {
  const digits = phone && normalizeWhatsappPhone(phone)
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : null
}

export function orderStatusMessage(order: Pick<Order, 'buyer_name' | 'order_code' | 'status' | 'total_cents'>): string {
  const greeting = order.buyer_name ? `Hi ${order.buyer_name}` : 'Hi'
  return `${greeting}! Here’s an update on your LinkDrop order ${order.order_code}.\nStatus: ${statusLabels[order.status]}\nTotal: ${formatZar(order.total_cents)}`
}

export function orderLinkMessage(details: {
  businessName: string
  productName: string
  orderCode: string
  checkoutUrl: string
}): string {
  return `Hi! Here’s your checkout link from ${details.businessName} for ${details.productName} (order ${details.orderCode}):\n${details.checkoutUrl}`
}

export function orderReceiptMessage(orderCode: string, totalCents: number): string {
  return `Hi! I’ve paid ${formatZar(totalCents)} for my LinkDrop order ${orderCode}. Here’s my payment confirmation.`
}
