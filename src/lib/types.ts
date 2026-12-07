export type OrderStatus = 'awaiting_payment' | 'paid' | 'dispatched' | 'delivered' | 'cancelled'
export type DeliveryMethod = 'delivery' | 'pickup'

export type Merchant = {
  id: string
  business_name: string
  slug: string
  whatsapp_phone: string
  default_delivery_fee_cents: number
  created_at: string
}

export type Product = {
  id: string
  merchant_id: string
  name: string
  description: string | null
  price_cents: number
  stock_count: number
  is_active: boolean
  created_at: string
}

export type Order = {
  id: string
  order_code: string
  merchant_id: string
  product_id: string
  product_name: string
  quantity: number
  subtotal_cents: number
  quoted_delivery_fee_cents: number
  delivery_fee_cents: number
  total_cents: number
  buyer_name: string | null
  buyer_phone: string | null
  buyer_email: string | null
  delivery_method: DeliveryMethod | null
  delivery_address: string | null
  status: OrderStatus
  paystack_reference: string | null
  paystack_authorization_url: string | null
  payment_initialization_started_at: string | null
  inventory_shortfall: number
  paid_at: string | null
  created_at: string
}

export type CheckoutSummary = Pick<
  Order,
  | 'order_code'
  | 'product_name'
  | 'quantity'
  | 'subtotal_cents'
  | 'quoted_delivery_fee_cents'
  | 'delivery_fee_cents'
  | 'total_cents'
  | 'status'
  | 'delivery_method'
> & {
  business_name: string
  merchant_whatsapp_phone: string
  payment_started: boolean
}

export type BuyerDetails = {
  buyerName: string
  buyerEmail: string
  buyerPhone: string
  deliveryMethod: DeliveryMethod
  deliveryAddress?: string
}

type Table<Row, Insert = Partial<Row>> = {
  Row: Row
  Insert: Insert
  Update: Partial<Row>
  Relationships: []
}

export type Database = {
  public: {
    Tables: {
      merchants: Table<Merchant, Omit<Merchant, 'created_at'>>
      products: Table<Product, Omit<Product, 'id' | 'created_at' | 'is_active'> & { is_active?: boolean }>
      orders: Table<Order>
    }
    Views: Record<never, never>
    Functions: {
      create_order_link: {
        Args: { p_product_id: string; p_quantity: number; p_delivery_fee_cents?: number | null }
        Returns: Order
      }
      advance_order_status: {
        Args: { p_order_id: string; p_status: OrderStatus }
        Returns: Order
      }
      get_checkout: { Args: { p_order_code: string }; Returns: CheckoutSummary | null }
    }
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}
