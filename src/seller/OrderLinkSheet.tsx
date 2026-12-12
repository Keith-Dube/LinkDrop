import { Check, Copy, Link2, MessageCircle, Package, Plus } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { formatZar, parseZar } from "../lib/format";
import { supabase } from "../lib/supabase";
import type { Merchant, Order, Product } from "../lib/types";
import { orderLinkMessage } from "../lib/whatsapp";
import { checkoutUrl, fetchProducts, sellerError } from "./data";
import { EmptyState, Sheet } from "./ui";

const minimumChargeCents = 100;
const maximumChargeCents = 2_147_483_647;

export function OrderLinkSheet({
  merchant,
  close,
  onCreated,
}: {
  merchant: Merchant;
  close: () => void;
  onCreated: (order: Order) => void;
}) {
  const productLabel = useId();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [lines, setLines] = useState<{ key: number; id: string; quantity: string }[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [deliveryFee, setDeliveryFee] = useState("");
  const [protectedCheckout, setProtectedCheckout] = useState(false);
  const [promisedCondition, setPromisedCondition] = useState("");
  const [loadError, setLoadError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [loadingVersion, setLoadingVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [createdOrder, setCreatedOrder] = useState<Order | null>(null);
  const [copied, setCopied] = useState<"link" | "message" | "">("");
  const [copyError, setCopyError] = useState("");
  const [showMessage, setShowMessage] = useState(false);


  useEffect(() => {
    let current = true;
    fetchProducts(merchant.id, true).then(
      (items) => {
        if (!current) return;
        setProducts(items);
        if (items[0]) setLines([{ key: 0, id: items[0].id, quantity: "1" }]);
      },
      (error: unknown) => {
        if (current) setLoadError(sellerError(error, "Could not load your products."));
      },
    );
    return () => { current = false; };
  }, [merchant.id, loadingVersion]);

  const selected = lines.map(({ id, quantity }) => ({
    product: products?.find((item) => item.id === id),
    units: Number(quantity),
  }));
  const validQuantity = selected.length > 0 && selected.every(({ product, units }) =>
    product && Number.isInteger(units) && units > 0 && units <= product.stock_count);
  const available = products?.find((item) => !lines.some((line) => line.id === item.id));
  const override = deliveryFee.trim() ? parseZar(deliveryFee) : null;
  const validFee = !deliveryFee.trim() || (override !== null && override >= 0);
  const feeCents = override ?? merchant.default_delivery_fee_cents;
  const subtotal = validQuantity ? selected.reduce((sum, line) => sum + (line.product?.price_cents ?? 0) * line.units, 0) : 0;
  const total = subtotal + feeCents;
  const shareUrl = createdOrder ? checkoutUrl(createdOrder.order_code) : "";
  const shareMessage = createdOrder ? orderLinkMessage({
    businessName: merchant.business_name,
    productName: createdOrder.product_name,
    orderCode: createdOrder.order_code,
    checkoutUrl: shareUrl,
  }) : "";

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !validQuantity) return;
    setSubmitError("");
    if (!validFee) {
      setSubmitError("Enter a valid delivery fee in rand.");
      return;
    }
    if (total < minimumChargeCents || total > maximumChargeCents) {
      setSubmitError(`The order total must be between ${formatZar(minimumChargeCents)} and ${formatZar(maximumChargeCents)}.`);
      return;
    }

    setBusy(true);
    try {
      const orderArgs = {
        p_items: lines.map((line) => ({ product_id: line.id, quantity: Number(line.quantity) })),
        p_delivery_fee_cents: override,
      };
      const { data, error } = protectedCheckout
        ? await supabase.rpc("create_protected_order_link", { ...orderArgs, p_promised_condition: promisedCondition.trim() })
        : await supabase.rpc("create_multi_order_link", orderArgs);
      if (error) throw error;
      if (!data) throw new Error("The order link could not be created.");
      setCreatedOrder(data);
      onCreated(data);
    } catch (error: unknown) {
      setSubmitError(sellerError(error, "Could not create the order link. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function copy(kind: "link" | "message") {
    setCopied("");
    setCopyError("");
    try {
      await navigator.clipboard.writeText(kind === "link" ? shareUrl : shareMessage);
      setCopied(kind);
    } catch {
      if (kind === "message") setShowMessage(true);
      setCopyError("Clipboard access is unavailable. Select and copy the text below.");
    }
  }

  return (
    <Sheet
      title={createdOrder ? "Checkout link ready" : "Create order link"}
      icon={createdOrder ? <Check size={22} /> : <Link2 size={22} />}
      close={close}
      busy={busy}
    >
      {createdOrder ? (
        <>
          <div className="seller-sheet-content seller-form-stack">
            <div className="seller-share-summary">
              <div className="seller-product-icon" aria-hidden="true"><Package size={20} /></div>
              <div>
                <strong>{createdOrder.product_name}</strong>
                <p>{createdOrder.quantity} {createdOrder.quantity === 1 ? "unit" : "units"} · {formatZar(createdOrder.total_cents)} with delivery</p>
              </div>
            </div>
            <p className="seller-sheet-description">Send this link in a WhatsApp or Instagram chat so your customer can choose delivery or pickup and pay.</p>
            {createdOrder.protection_state && <div className="notice">Buyer protection test. Payment confirmation and release are simulated.</div>}
            {copyError && <div className="notice notice-error" role="alert">{copyError}</div>}
            <label className="field">
              <span>Checkout link</span>
              <input readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()} />
            </label>
            {showMessage && (
              <label className="field">
                <span>WhatsApp DM message</span>
                <textarea readOnly rows={4} value={shareMessage} onFocus={(event) => event.currentTarget.select()} />
              </label>
            )}
            <div className="seller-share-actions">
              <button className="button button-primary" type="button" onClick={() => void copy("link")}>
                {copied === "link" ? <Check size={18} /> : <Copy size={18} />}
                {copied === "link" ? "Link copied" : "Copy link"}
              </button>
              <button className="button button-secondary" type="button" onClick={() => void copy("message")}>
                {copied === "message" ? <Check size={18} /> : <MessageCircle size={18} />}
                {copied === "message" ? "Message copied" : "Copy WhatsApp DM message"}
              </button>
            </div>
            <span className="sr-only" role="status">{copied === "link" ? "Checkout link copied." : copied === "message" ? "WhatsApp message copied." : ""}</span>
          </div>
          <footer className="seller-sheet-footer">
            <button type="button" className="button button-secondary" onClick={close}>Done</button>
          </footer>
        </>
      ) : loadError ? (
        <div className="seller-sheet-content seller-form-stack">
          <div className="notice notice-error" role="alert">{loadError}</div>
          <button type="button" className="button button-secondary" onClick={() => {
            setLoadError("");
            setLoadingVersion((version) => version + 1);
          }}>Try again</button>
        </div>
      ) : products === null ? (
        <div className="seller-sheet-content seller-loading" role="status">Loading your products…</div>
      ) : products.length === 0 ? (
        <div className="seller-sheet-content">
          <EmptyState
            icon={<Package size={28} />}
            title="No products available"
            action={<Link to="/products" className="button button-primary" onClick={close}>Manage products</Link>}
          >Add an active product with stock to create a checkout link.</EmptyState>
        </div>
      ) : (
        <form className="seller-sheet-form" onSubmit={create}>
          <div className="seller-sheet-content seller-form-stack">
            <p className="seller-sheet-description">Choose what you’re selling. Your customer fills in their details at checkout.</p>
            {submitError && <div className="notice notice-error" role="alert">{submitError}</div>}
            {lines.map((line, index) => {
              const item = selected[index].product;
              const update = (change: Partial<typeof line>) =>
                setLines((current) => current.map((entry) => entry.key === line.key ? { ...entry, ...change } : entry));
              return (
                <div className="seller-field-grid" key={line.key}>
                  <label className="field"><span id={`${productLabel}-${line.key}`}>Product {index + 1}</span>
                    <select aria-labelledby={`${productLabel}-${line.key}`} disabled={busy} value={line.id} onChange={(event) => update({ id: event.target.value, quantity: "1" })}>
                      {products.filter((product) => product.id === line.id || !lines.some((entry) => entry.id === product.id))
                        .map((product) => <option value={product.id} key={product.id}>{product.name} · {formatZar(product.price_cents)}</option>)}
                    </select>
                  </label>
                  <label className="field"><span>Quantity</span>
                    <input type="number" min="1" max={item?.stock_count} step="1" required disabled={busy}
                      value={line.quantity} onChange={(event) => update({ quantity: event.target.value })} />
                  </label>
                  {lines.length > 1 && <button type="button" className="text-button" disabled={busy}
                    onClick={() => setLines((current) => current.filter((entry) => entry.id !== line.id))}>Remove {item?.name}</button>}
                </div>
              );
            })}
            {available && lines.length < 20 && <button type="button" className="button button-secondary"
              disabled={busy} onClick={() => {
              setLines((current) => [...current, { key: nextKey, id: available.id, quantity: "1" }]);
              setNextKey((current) => current + 1);
            }}>
              <Plus size={17} /> Add another product
            </button>}
            <label className="field">
              <span>Delivery fee override <small>(optional)</small></span>
              <input inputMode="decimal" type="text" placeholder={formatZar(merchant.default_delivery_fee_cents)} disabled={busy} value={deliveryFee} onChange={(event) => setDeliveryFee(event.target.value)} />
              <small>Pickup is free. Leave blank to use your default delivery fee.</small>
            </label>
            <label className="seller-active-field">
              <span>
                <strong>Buyer protection (test only)</strong>
                <span>The buyer can confirm receipt or report an issue. Releases are simulated.</span>
              </span>
              <input type="checkbox" checked={protectedCheckout} disabled={busy}
                onChange={(event) => setProtectedCheckout(event.target.checked)} />
            </label>
            {protectedCheckout && <label className="field">
              <span>Promised condition</span>
              <textarea required rows={3} maxLength={500} disabled={busy} value={promisedCondition}
                onChange={(event) => setPromisedCondition(event.target.value)}
                placeholder="Describe each item’s condition and what is included" />
            </label>}
            <dl className="seller-cost">
              <div><dt>Subtotal</dt><dd>{formatZar(subtotal)}</dd></div>
              <div><dt>Delivery fee</dt><dd>{validFee ? formatZar(feeCents) : "—"}</dd></div>
              <div><dt>Total with delivery</dt><dd>{validQuantity && validFee ? formatZar(total) : "—"}</dd></div>
            </dl>
          </div>
          <footer className="seller-sheet-footer">
            <button className="button button-secondary" type="button" onClick={close} disabled={busy}>Cancel</button>
            <button className="button button-primary" type="submit" disabled={busy || !validQuantity}>
              <Plus size={18} /> {busy ? "Creating…" : "Create order link"}
            </button>
          </footer>
        </form>
      )}
    </Sheet>
  );
}
