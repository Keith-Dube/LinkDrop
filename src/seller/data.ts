import { supabase } from "../lib/supabase";
import type { Order, OrderStatus, Product } from "../lib/types";

const batchSize = 500;
export const orderPageSize = 12;

const orderErrors: Record<string, string> = {
  merchant_required: "Sign in again to create an order link.",
  product_unavailable: "This product is no longer available for checkout links.",
  quantity_unavailable: "There is insufficient stock for this quantity. Refresh your products and try again.",
  order_amount_invalid: "This order amount is outside the accepted range.",
  order_not_found: "This order is no longer available.",
  payment_in_progress: "The buyer has started payment. This order can be cancelled once payment is confirmed.",
  order_status_transition_invalid: "The order status has changed. Close the details and refresh the dashboard.",
};

export async function fetchProducts(merchantId: string, sellableOnly = false): Promise<Product[]> {
  const products: Product[] = [];

  for (let offset = 0; ; offset += batchSize) {
    let query = supabase
      .from("products")
      .select("*")
      .eq("merchant_id", merchantId)
      .order("name")
      .order("id")
      .range(offset, offset + batchSize - 1);

    if (sellableOnly) query = query.eq("is_active", true).gt("stock_count", 0);

    const { data, error } = await query;
    if (error) throw error;
    products.push(...data);
    if (data.length < batchSize) return products;
  }
}

export async function fetchOrders(
  merchantId: string,
  status: OrderStatus | "all",
  page: number,
): Promise<{ orders: Order[]; count: number }> {
  const offset = page * orderPageSize;
  let query = supabase
    .from("orders")
    .select("*", { count: "exact" })
    .eq("merchant_id", merchantId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + orderPageSize - 1);

  if (status !== "all") query = query.eq("status", status);

  const { data, count, error } = await query;
  if (error) throw error;

  return { orders: data, count: count ?? data.length };
}

export type DashboardMetrics = {
  paidTodayCents: number;
  awaitingPaymentCount: number;
  lowStockCount: number;
};

export async function fetchMetrics(merchantId: string): Promise<DashboardMetrics> {
  const [paidTodayCents, awaiting, lowStock] = await Promise.all([
    fetchPaidToday(merchantId),
    supabase.from("orders")
      .select("id", { count: "exact", head: true })
      .eq("merchant_id", merchantId)
      .eq("status", "awaiting_payment"),
    supabase.from("products")
      .select("id", { count: "exact", head: true })
      .eq("merchant_id", merchantId)
      .lte("stock_count", 3),
  ]);

  if (awaiting.error) throw awaiting.error;
  if (lowStock.error) throw lowStock.error;

  return {
    paidTodayCents,
    awaitingPaymentCount: awaiting.count ?? 0,
    lowStockCount: lowStock.count ?? 0,
  };
}

async function fetchPaidToday(merchantId: string): Promise<number> {
  // South African Standard Time is UTC+2 throughout the year.
  const offsetMs = 2 * 60 * 60 * 1000;
  const localDate = new Date(Date.now() + offsetMs);
  const start = new Date(localDate.setUTCHours(0, 0, 0, 0) - offsetMs);
  const end = new Date(localDate.setUTCDate(localDate.getUTCDate() + 1) - offsetMs);
  let total = 0;

  for (let offset = 0; ; offset += batchSize) {
    const { data, error } = await supabase
      .from("orders")
      .select("total_cents")
      .eq("merchant_id", merchantId)
      .gte("paid_at", start.toISOString())
      .lt("paid_at", end.toISOString())
      .order("id")
      .range(offset, offset + batchSize - 1);

    if (error) throw error;
    total += data.reduce((sum, order) => sum + order.total_cents, 0);
    if (data.length < batchSize) return total;
  }
}

export function sellerError(error: unknown, fallback: string): string {
  if (typeof error === "object" && error && "message" in error && typeof error.message === "string") {
    return Object.hasOwn(orderErrors, error.message) ? orderErrors[error.message] : error.message;
  }
  return fallback;
}

export function checkoutUrl(orderCode: string): string {
  return new URL(`/pay/${encodeURIComponent(orderCode)}`, window.location.origin).href;
}
