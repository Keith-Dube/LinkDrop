import { Check, ClipboardList, Copy, MessageCircle, Package, Truck } from "lucide-react";
import { useState } from "react";
import { formatZar } from "../lib/format";
import { supabase } from "../lib/supabase";
import type { Order, OrderStatus } from "../lib/types";
import { orderStatusMessage, whatsappLink } from "../lib/whatsapp";
import { checkoutUrl, sellerError } from "./data";
import { Sheet, StatusPill } from "./ui";
import { protectionLabels, sellerProtectionState } from "../lib/protection";

const initializationLeaseMs = 120_000;

export function OrderDetailsSheet({
  order,
  close,
  onChanged,
}: {
  order: Order;
  close: () => void;
  onChanged: (order: Order) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmCancellation, setConfirmCancellation] = useState(false);
  const [paymentFeedback, setPaymentFeedback] = useState("");
  const [copied, setCopied] = useState(false);
  const [showLink, setShowLink] = useState(false);

  const awaiting = order.status === "awaiting_payment";
  const protection = sellerProtectionState(order);
  const paymentStarted = order.payment_initialization_started_at
    && Date.now() - Date.parse(order.payment_initialization_started_at) < initializationLeaseMs;
  const canCancel = order.status === "paid" || order.status === "dispatched"
    || (awaiting && !paymentStarted && !order.paystack_authorization_url);
  const nextStatus = order.status === "paid" ? "dispatched" : order.status === "dispatched" ? "delivered" : null;
  const whatsAppUrl = order.buyer_phone ? whatsappLink(order.buyer_phone, orderStatusMessage(order)) : null;

  async function advance(status: OrderStatus) {
    setError("");
    setBusy(true);
    try {
      const { data, error: requestError } = await supabase.rpc("advance_order_status", {
        p_order_id: order.id,
        p_status: status,
      });
      if (requestError) throw requestError;
      if (!data) throw new Error("The order status could not be updated.");
      onChanged(data);
      setConfirmCancellation(false);
    } catch (problem: unknown) {
      setError(sellerError(problem, "Could not update the order. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function restartPayment() {
    setBusy(true);
    setError("");
    setPaymentFeedback("");
    try {
      const { data, error: issue } = await supabase.functions.invoke<{ state: string }>("verify-paystack-payment", {
        body: { orderCode: order.order_code, action: "restart" },
      });
      if (issue || !data) throw new Error("Could not check the previous payment. Try again.");
      if (data.state === "ready" || data.state === "paid") {
        const updated = await supabase.from("orders").select("*").eq("id", order.id).single();
        if (updated.error) throw updated.error;
        onChanged(updated.data);
      }
      setPaymentFeedback(data.state === "ready"
        ? "Checkout is ready for a new payment. Copy and resend the same order link."
        : data.state === "paid" ? "Paystack confirmed this payment."
        : "A replacement is unavailable while Paystack has not confirmed that the previous attempt failed or was abandoned.");
    } catch (issue: unknown) {
      setError(sellerError(issue, "Could not check the previous payment."));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(checkoutUrl(order.order_code));
      setCopied(true);
    } catch {
      setShowLink(true);
    }
  }

  return (
    <Sheet title="Order details" icon={<ClipboardList size={22} />} close={close} busy={busy}>
      <div className="seller-sheet-content seller-form-stack">
        <div className="seller-detail-status">
          <strong className="seller-order-code">{order.order_code}</strong>
          <StatusPill status={order.status} />
        </div>
        {error && <div className="notice notice-error" role="alert">{error}</div>}
        {protection && <div className="notice">
          <div>
            <strong>{protectionLabels[protection]}</strong>
            {protection === "pending_receipt" && <p>Paystack confirmed the test payment. After you mark this order delivered, the buyer has 48 hours to confirm receipt before manual review.</p>}
            {protection === "review" && <p>A LinkDrop administrator will review this order. This test does not move funds.</p>}
            {order.promised_condition && <p className="protection-condition">{order.promised_condition}</p>}
          </div>
        </div>}
        {paymentFeedback && <div className="notice" role="status">{paymentFeedback}</div>}
        {awaiting && order.paystack_authorization_url &&
          <button className="button button-secondary" type="button" disabled={busy}
            onClick={() => void restartPayment()}>Check payment and reopen checkout</button>}
        {order.payment_review_required && <div className="notice notice-error" role="alert">
          A previous payment attempt succeeded after checkout was reopened. Review this order in Paystack before fulfilment.
        </div>}
        {order.inventory_shortfall > 0 && (
          <div className="notice seller-stock-notice">Payment received. Inventory was short by {order.inventory_shortfall} {order.inventory_shortfall === 1 ? "unit" : "units"}.</div>
        )}
        <div className="seller-share-summary">
          <div className="seller-product-icon" aria-hidden="true"><Package size={20} /></div>
          <div>
            <strong>{order.product_name}</strong>
            {order.items && order.items.length > 1 && <ul>{order.items.map((item) =>
              <li key={item.product_id}>{item.quantity} × {item.product_name}</li>)}</ul>}
            <p>{order.quantity} {order.quantity === 1 ? "unit" : "units"}</p>
          </div>
        </div>
        <dl className="seller-detail-grid">
          <div>
            <dt>Customer</dt>
            <dd>{order.buyer_name || "Details pending"}</dd>
            {order.buyer_phone && <dd className="seller-subtext">+{order.buyer_phone}</dd>}
          </div>
          <div>
            <dt>Fulfilment</dt>
            <dd>{order.delivery_method === "delivery" ? "Delivery" : order.delivery_method === "pickup" ? "Pickup" : "Not selected"}</dd>
            {order.delivery_address && <dd className="seller-subtext">{order.delivery_address}</dd>}
          </div>
        </dl>
        <dl className="seller-cost">
          <div><dt>Subtotal</dt><dd>{formatZar(order.subtotal_cents)}</dd></div>
          <div><dt>Delivery fee</dt><dd>{formatZar(order.delivery_fee_cents)}</dd></div>
          <div><dt>{awaiting && !order.delivery_method ? "Total with delivery" : "Total"}</dt><dd>{formatZar(order.total_cents)}</dd></div>
        </dl>
        {(whatsAppUrl || awaiting) && (
          <div className="seller-share-actions">
            {whatsAppUrl && (
              <a href={whatsAppUrl} className="button button-secondary" target="_blank" rel="noreferrer">
                <MessageCircle size={18} /> WhatsApp status
              </a>
            )}
            {awaiting && (
              <button className="button button-secondary" type="button" onClick={() => void copy()}>
                {copied ? <Check size={18} /> : <Copy size={18} />} {copied ? "Link copied" : "Copy checkout link"}
              </button>
            )}
          </div>
        )}
        {showLink && (
          <label className="field">
            <span>Select and copy the checkout link</span>
            <input readOnly value={checkoutUrl(order.order_code)} onFocus={(event) => event.currentTarget.select()} />
          </label>
        )}
        <span className="sr-only" role="status">{copied ? "Checkout link copied." : ""}</span>
        {confirmCancellation && canCancel && (
          <div className="seller-cancel-confirm">
            <strong>Cancel this order?</strong>
            <p>{order.paid_at
              ? (protection ? "An open protection test will go to manual review." : "Any refund for this order must be issued separately in Paystack.")
              : "This checkout link will stop accepting payments."}</p>
            <div className="seller-share-actions">
              <button className="button button-secondary" type="button" disabled={busy} onClick={() => setConfirmCancellation(false)}>Keep order</button>
              <button className="button seller-danger" type="button" disabled={busy} onClick={() => void advance("cancelled")}>{busy ? "Cancelling…" : "Confirm cancellation"}</button>
            </div>
          </div>
        )}
      </div>
      <footer className="seller-sheet-footer seller-sheet-footer--order">
        {canCancel && !confirmCancellation && (
          <button className="button button-ghost seller-cancel-action" type="button" disabled={busy} onClick={() => setConfirmCancellation(true)}>Cancel order</button>
        )}
        {nextStatus && !confirmCancellation ? (
          <button className="button button-primary" type="button" disabled={busy} onClick={() => void advance(nextStatus)}>
            {nextStatus === "dispatched" ? <Truck size={18} /> : <Check size={18} />}
            {busy ? "Updating…" : nextStatus === "dispatched" ? "Mark dispatched" : "Mark delivered"}
          </button>
        ) : (
          <button className="button button-secondary" type="button" onClick={close} disabled={busy}>Done</button>
        )}
      </footer>
    </Sheet>
  );
}
