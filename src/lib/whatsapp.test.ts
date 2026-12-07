import { describe, expect, it } from 'vitest'
import { normalizeWhatsappPhone, orderLinkMessage, orderReceiptMessage, orderStatusMessage, whatsappLink } from './whatsapp'

describe('WhatsApp deep links', () => {
  it.each(['082 123 4567', '+27 82 123 4567', '0027 82 123 4567', '+27 (0)82-123-4567', '27821234567'])(
    'normalizes %s to international digits',
    (phone) => expect(normalizeWhatsappPhone(phone)).toBe('27821234567'),
  )

  it.each(['', '2782123', '+27 082 123 4567', 'hello 082 123 4567', '+27821234567?text=abc'])(
    'rejects %s',
    (phone) => expect(whatsappLink(phone, 'Hi')).toBeNull(),
  )

  it('encodes one complete message parameter', () => {
    const message = 'Hi, Zoë! & Thanks.\nOrder LD-8492, R450.00'
    const url = new URL(whatsappLink('082 123 4567', message)!)
    expect(url.origin).toBe('https://wa.me')
    expect(url.pathname).toBe('/27821234567')
    expect([...url.searchParams]).toEqual([['text', message]])
  })
})

describe('order messages', () => {
  it('includes the order code, status and amount in a buyer update', () => {
    expect(orderStatusMessage({
      buyer_name: 'Naledi', order_code: 'LD-8492', status: 'dispatched', total_cents: 45000,
    })).toBe('Hi Naledi! Here’s an update on your LinkDrop order LD-8492.\nStatus: Dispatched\nTotal: R450.00')
  })

  it('includes the seller, product and checkout URL in the share message', () => {
    expect(orderLinkMessage({
      businessName: 'Suki Studio', productName: 'Ceramic mug', orderCode: 'LD-8492',
      checkoutUrl: 'https://linkdrop.example/pay/LD-8492',
    })).toContain('Suki Studio for Ceramic mug (order LD-8492):\nhttps://linkdrop.example/pay/LD-8492')
  })

  it('includes the order code and paid total in a receipt', () => {
    expect(orderReceiptMessage('LD-8492', 29900)).toContain('paid R299.00 for my LinkDrop order LD-8492')
  })
})
