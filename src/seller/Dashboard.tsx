import {
  ArrowDownLeft, ArrowLeft, ArrowRight, CalendarDays, Clock3, Ellipsis,
  Link2, MessageCircle, Package, Plus, RefreshCw, ShoppingBag,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { formatZar } from "../lib/format";
import type { Merchant, Order, OrderStatus } from "../lib/types";
import { orderStatusMessage, whatsappLink } from "../lib/whatsapp";
import { fetchMetrics, fetchOrders, orderPageSize, sellerError, type DashboardMetrics } from "./data";
import { OrderDetailsSheet } from "./OrderDetailsSheet";
import { OrderLinkSheet } from "./OrderLinkSheet";
import { EmptyState, StatusPill } from "./ui";
import "./seller.css";

const filters = [
  ["all", "All"],
  ["awaiting_payment", "Awaiting payment"],
  ["paid", "Paid"],
  ["dispatched", "Dispatched"],
  ["delivered", "Delivered"],
] as const satisfies ReadonlyArray<readonly [OrderStatus | "all", string]>;

const shortDate = new Intl.DateTimeFormat("en-ZA", {
  day: "numeric",
  month: "short",
  timeZone: "Africa/Johannesburg",
});
const dashboardDate = new Intl.DateTimeFormat("en-ZA", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "Africa/Johannesburg",
});

type Filter = (typeof filters)[number][0];
type OrdersResult = { orders: Order[]; count: number };
type Result<T> =
  | { key: string; version: number; data: T; error?: never }
  | { key: string; version: number; data?: never; error: string };

export function Dashboard({ merchant }: { merchant: Merchant }) {
  const [status, setStatus] = useState<Filter>("all");
  const [page, setPage] = useState(0);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [metricResult, setMetricResult] = useState<Result<DashboardMetrics> | null>(null);
  const [ordersResult, setOrdersResult] = useState<Result<OrdersResult> | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const merchantId = merchant.id;
  const ordersKey = `${merchantId}:${status}:${page}`;

  useEffect(() => {
    let current = true;
    fetchMetrics(merchantId).then(
      (data) => {
        if (current) setMetricResult({ key: merchantId, version: refreshVersion, data });
      },
      (error: unknown) => {
        if (current) setMetricResult({ key: merchantId, version: refreshVersion, error: sellerError(error, "Could not load dashboard totals.") });
      },
    );
    return () => { current = false; };
  }, [merchantId, refreshVersion]);

  useEffect(() => {
    let current = true;
    fetchOrders(merchantId, status, page).then(
      (data) => {
        if (!current) return;
        const finalPage = Math.max(0, Math.ceil(data.count / orderPageSize) - 1);
        if (page > finalPage) {
          setPage(finalPage);
          return;
        }
        setOrdersResult({ key: ordersKey, version: refreshVersion, data });
        setSelectedOrder((selected) => data.orders.find((order) => order.id === selected?.id) ?? selected);
      },
      (error: unknown) => {
        if (current) setOrdersResult({ key: ordersKey, version: refreshVersion, error: sellerError(error, "Could not load your orders.") });
      },
    );
    return () => { current = false; };
  }, [merchantId, ordersKey, page, refreshVersion, status]);

  useEffect(() => {
    const refreshOnFocus = () => setRefreshVersion((version) => version + 1);
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, []);

  const board = ordersResult?.key === ordersKey && (ordersResult.data || ordersResult.version === refreshVersion) ? ordersResult : null;
  const metrics = metricResult?.key === merchantId && (metricResult.data || metricResult.version === refreshVersion) ? metricResult : null;
  const refreshing = board?.version !== refreshVersion || metrics?.version !== refreshVersion;
  const rows = board?.data?.orders ?? [];
  const count = board?.data?.count ?? 0;
  const first = page * orderPageSize + 1;
  const last = Math.min((page + 1) * orderPageSize, count);

  function refresh() {
    setRefreshVersion((version) => version + 1);
  }

  function selectFilter(filter: Filter) {
    setStatus(filter);
    setPage(0);
  }

  return (
    <div className="seller-page">
      <header className="seller-page-heading">
        <div>
          <div className="seller-today"><CalendarDays size={15} aria-hidden="true" /> {dashboardDate.format(new Date())}</div>
          <h1>Dashboard</h1>
        </div>
        <div className="seller-heading-actions">
          <button type="button" className="button button-secondary seller-icon-button" aria-label="Refresh dashboard" title="Refresh dashboard" disabled={refreshing} onClick={refresh}>
            <RefreshCw size={19} />
          </button>
          <button type="button" className="button button-primary" onClick={() => setCreateOpen(true)}>
            <Plus size={20} /> Create order link
          </button>
        </div>
      </header>

      {metrics?.error && <div className="notice notice-error" role="alert">{metrics.error}</div>}
      <dl className="seller-metrics" aria-label="Dashboard totals" aria-busy={!metrics}>
        <div className="seller-metric">
          <dt><span className="seller-metric-icon seller-metric-icon--paid"><ArrowDownLeft size={22} aria-hidden="true" /></span> Paid today</dt>
          <dd className="seller-metric-value">{metrics?.data ? formatZar(metrics.data.paidTodayCents) : "—"}</dd>
          <dd className="seller-metric-caption">South African time</dd>
        </div>
        <div className="seller-metric">
          <dt><span className="seller-metric-icon seller-metric-icon--waiting"><Clock3 size={21} aria-hidden="true" /></span> Awaiting payment</dt>
          <dd className="seller-metric-value">{metrics?.data?.awaitingPaymentCount ?? "—"}</dd>
          <dd><button type="button" className="seller-metric-link" onClick={() => selectFilter("awaiting_payment")}>View orders <ArrowRight size={14} /></button></dd>
        </div>
        <div className="seller-metric">
          <dt><span className="seller-metric-icon seller-metric-icon--stock"><Package size={20} aria-hidden="true" /></span> Low stock</dt>
          <dd className="seller-metric-value">{metrics?.data?.lowStockCount ?? "—"}</dd>
          <dd><Link to="/products" className="seller-metric-link">View products <ArrowRight size={14} /></Link></dd>
        </div>
      </dl>

      <section className="seller-board" aria-labelledby="orders-heading">
        <header className="seller-board-heading">
          <div className="seller-board-title">
            <div className="seller-board-icon"><ShoppingBag size={20} aria-hidden="true" /></div>
            <h2 id="orders-heading">Orders</h2>
            {board?.data && <span className="seller-count">{count}</span>}
          </div>
        </header>
        <div className="seller-filters" aria-label="Filter orders by status" role="group">
          {filters.map(([value, label]) => (
            <button
              type="button"
              key={value}
              className="seller-filter"
              aria-pressed={status === value}
              onClick={() => selectFilter(value)}
            >{label}</button>
          ))}
        </div>

        {!board ? (
          <div className="seller-loading seller-board-message" role="status">Loading orders…</div>
        ) : board.error ? (
          <div className="seller-board-message">
            <div className="notice notice-error" role="alert">{board.error}</div>
            <button type="button" className="button button-secondary" onClick={refresh}>Try again</button>
          </div>
        ) : rows.length ? (
          <>
            <table className="seller-table" role="table">
              <caption className="sr-only">Seller orders</caption>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">Order</th>
                  <th role="columnheader" scope="col">Product</th>
                  <th role="columnheader" scope="col">Customer</th>
                  <th role="columnheader" scope="col">Total</th>
                  <th role="columnheader" scope="col">Status</th>
                  <th role="columnheader" scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map((order) => <OrderRow key={order.id} order={order} onDetails={() => setSelectedOrder(order)} />)}
              </tbody>
            </table>
            {count > orderPageSize && (
              <div className="seller-pagination">
                <span>Showing {first}–{last} of {count}</span>
                <div className="seller-pagination-actions">
                  <button className="button button-secondary seller-icon-button" type="button" aria-label="Previous page" disabled={!page} onClick={() => setPage((value) => value - 1)}><ArrowLeft size={18} /></button>
                  <button className="button button-secondary seller-icon-button" type="button" aria-label="Next page" disabled={last >= count} onClick={() => setPage((value) => value + 1)}><ArrowRight size={18} /></button>
                </div>
              </div>
            )}
          </>
        ) : (
          <EmptyState
            icon={status === "all" ? <Link2 size={29} /> : <ShoppingBag size={28} />}
            title={status === "all" ? "No orders yet" : "No orders with this status"}
            action={status === "all" ? (
              <button type="button" className="button button-secondary" onClick={() => setCreateOpen(true)}><Plus size={18} /> Create order link</button>
            ) : (
              <button type="button" className="button button-secondary" onClick={() => selectFilter("all")}>View all orders <ArrowRight size={16} /></button>
            )}
          >
            {status === "all" ? "Create a checkout link and share it with a customer to get started." : "Orders will appear here when they reach this status."}
          </EmptyState>
        )}
      </section>

      {createOpen && (
        <OrderLinkSheet merchant={merchant} close={() => setCreateOpen(false)} onCreated={() => {
          selectFilter("all");
          refresh();
        }} />
      )}
      {selectedOrder && (
        <OrderDetailsSheet
          key={selectedOrder.id}
          order={selectedOrder}
          close={() => setSelectedOrder(null)}
          onChanged={(order) => {
            setSelectedOrder(order);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function OrderRow({ order, onDetails }: { order: Order; onDetails: () => void }) {
  const whatsAppUrl = order.buyer_phone ? whatsappLink(order.buyer_phone, orderStatusMessage(order)) : null;
  const createdAt = new Date(order.created_at);
  return (
    <tr role="row">
      <td role="cell" className="seller-order-id">
        <button type="button" className="seller-order-code seller-order-link" onClick={onDetails}>{order.order_code}</button>
        <time dateTime={order.created_at} className="seller-subtext">{shortDate.format(createdAt)}</time>
      </td>
      <td role="cell" className="seller-order-product">
        <strong>{order.product_name}</strong>
        <span className="seller-subtext">Qty {order.quantity}</span>
      </td>
      <td role="cell" className="seller-order-customer">
        {order.buyer_name ? (
          <>
            <strong>{order.buyer_name}</strong>
            <span className="seller-subtext">{order.delivery_method === "delivery" ? "Delivery" : order.delivery_method === "pickup" ? "Pickup" : ""}</span>
          </>
        ) : <span className="seller-subtext">Details pending</span>}
      </td>
      <td role="cell" className="seller-order-total">
        <strong>{formatZar(order.total_cents)}</strong>
        {!order.delivery_method && order.delivery_fee_cents > 0 && <span className="seller-subtext">With delivery</span>}
      </td>
      <td role="cell" className="seller-order-status">
        <StatusPill status={order.status} />
        {order.payment_review_required && <span className="seller-inventory-alert">Review payment</span>}
        {order.inventory_shortfall > 0 && (
          <span className="seller-inventory-alert">{order.inventory_shortfall} {order.inventory_shortfall === 1 ? "unit" : "units"} short</span>
        )}
      </td>
      <td role="cell" className="seller-order-actions">
        <div className="seller-row-actions">
          {whatsAppUrl && (
            <a
              href={whatsAppUrl}
              className="button button-secondary seller-icon-button seller-whatsapp-action"
              target="_blank"
              rel="noreferrer"
              aria-label={`WhatsApp status for ${order.order_code}`}
              title="WhatsApp status"
            ><MessageCircle size={18} /></a>
          )}
          <button
            type="button"
            className="button button-secondary seller-icon-button"
            onClick={onDetails}
            aria-label={`Manage order ${order.order_code}`}
            title="Order details"
          ><Ellipsis size={19} /></button>
        </div>
      </td>
    </tr>
  );
}
