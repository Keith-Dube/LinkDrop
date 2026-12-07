import { CircleAlert, Package, Pencil, Plus, RefreshCw } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { formatZar, parseZar } from "../lib/format";
import { supabase } from "../lib/supabase";
import type { Merchant, Product } from "../lib/types";
import { fetchProducts, sellerError } from "./data";
import { EmptyState, Sheet } from "./ui";
import "./seller.css";

const maximumInteger = 2_147_483_647;

export function Products({ merchant }: { merchant: Merchant }) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [togglingId, setTogglingId] = useState("");
  const merchantId = merchant.id;

  useEffect(() => {
    let current = true;
    fetchProducts(merchantId).then(
      (items) => {
        if (!current) return;
        setProducts(items);
        setLoadError("");
        setEditing((value) => {
          if (value === null || value === "new") return value;
          return items.find((item) => item.id === value.id) ?? null;
        });
      },
      (error: unknown) => {
        if (current) setLoadError(sellerError(error, "Could not load your products."));
      },
    );
    return () => { current = false; };
  }, [merchantId, refreshVersion]);

  function refresh() {
    setLoadError("");
    setRefreshVersion((version) => version + 1);
  }

  function showProduct(product: Product) {
    setProducts((items) => {
      const next = (items ?? []).filter((item) => item.id !== product.id);
      return [...next, product].sort((a, b) => a.name.localeCompare(b.name, "en-ZA"));
    });
  }

  async function toggle(product: Product) {
    if (togglingId) return;
    setTogglingId(product.id);
    setActionError("");
    setFeedback("");
    try {
      const { data, error } = await supabase.from("products")
        .update({ is_active: !product.is_active })
        .eq("id", product.id)
        .eq("merchant_id", merchantId)
        .eq("is_active", product.is_active)
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        refresh();
        throw new Error("This product changed in another session. The list has been refreshed.");
      }
      showProduct(data);
      setFeedback(`${data.name} is now ${data.is_active ? "active" : "inactive"}.`);
    } catch (error: unknown) {
      setActionError(sellerError(error, "Could not change the product’s availability."));
    } finally {
      setTogglingId("");
    }
  }

  return (
    <div className="seller-page">
      <header className="seller-page-heading">
        <div>
          <h1>Products</h1>
        </div>
        <div className="seller-heading-actions">
          <button type="button" className="button button-secondary seller-icon-button" aria-label="Refresh products" title="Refresh products" onClick={refresh}>
            <RefreshCw size={19} />
          </button>
          <button className="button button-primary" type="button" onClick={() => setEditing("new")}>
            <Plus size={20} /> Add product
          </button>
        </div>
      </header>

      <div className="sr-only" role="status">{feedback}</div>
      {actionError && <div className="notice notice-error" role="alert">{actionError}</div>}
      <section className="seller-board" aria-labelledby="products-heading">
        <header className="seller-board-heading seller-board-heading--standalone">
          <div className="seller-board-title">
            <div className="seller-board-icon"><Package size={20} aria-hidden="true" /></div>
            <h2 id="products-heading">Catalogue</h2>
            {products && <span className="seller-count">{products.length}</span>}
          </div>
        </header>
        {loadError ? (
          <div className="seller-board-message">
            <div className="notice notice-error" role="alert">{loadError}</div>
            <button className="button button-secondary" type="button" onClick={refresh}>Try again</button>
          </div>
        ) : !products ? (
          <div className="seller-loading seller-board-message" role="status">Loading products…</div>
        ) : products.length === 0 ? (
          <EmptyState
            icon={<Package size={28} />}
            title="No products yet"
            action={<button className="button button-secondary" type="button" onClick={() => setEditing("new")}><Plus size={18} /> Add your first product</button>}
          >Add a product with a price and stock quantity to start creating checkout links.</EmptyState>
        ) : (
          <table className="seller-table seller-product-table" role="table">
            <caption className="sr-only">Seller products</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">Product</th>
                <th role="columnheader" scope="col">Price</th>
                <th role="columnheader" scope="col">Stock</th>
                <th role="columnheader" scope="col">Availability</th>
                <th role="columnheader" scope="col"><span className="sr-only">Edit</span></th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {products.map((product) => (
                <tr role="row" key={product.id}>
                  <td role="cell" className="seller-product-name">
                    <div className="seller-product-cell">
                      <div className="seller-product-icon" aria-hidden="true"><Package size={19} /></div>
                      <div>
                        <strong>{product.name}</strong>
                        {product.description && <p className="seller-subtext seller-product-description">{product.description}</p>}
                      </div>
                    </div>
                  </td>
                  <td role="cell" className="seller-product-price">
                    <span className="seller-mobile-label">Price</span>
                    <strong>{formatZar(product.price_cents)}</strong>
                  </td>
                  <td role="cell" className="seller-product-stock">
                    <span className="seller-mobile-label">Stock</span>
                    <span className={`seller-stock-value${product.stock_count <= 3 ? " seller-stock-value--low" : ""}`}>
                      {product.stock_count <= 3 && <CircleAlert size={15} aria-hidden="true" />}
                      {product.stock_count === 0 ? "Out of stock" : `${product.stock_count} in stock`}
                    </span>
                  </td>
                  <td role="cell" className="seller-product-availability">
                    <button
                      type="button"
                      className="seller-switch"
                      role="switch"
                      aria-checked={product.is_active}
                      aria-label={`Active status for ${product.name}`}
                      disabled={!!togglingId}
                      onClick={() => void toggle(product)}
                    >
                      <span className="seller-switch-track" aria-hidden="true"><span /></span>
                      <span>{togglingId === product.id ? "Updating…" : product.is_active ? "Active" : "Inactive"}</span>
                    </button>
                  </td>
                  <td role="cell" className="seller-product-edit">
                    <div className="seller-row-actions">
                      <button className="button button-secondary seller-icon-button" type="button" aria-label={`Edit ${product.name}`} title="Edit product" onClick={() => setEditing(product)}>
                        <Pencil size={17} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {editing && (
        <ProductSheet
          key={editing === "new" ? editing : editing.id}
          merchantId={merchantId}
          product={editing === "new" ? null : editing}
          close={() => setEditing(null)}
          onSaved={(product) => {
            showProduct(product);
            setFeedback(editing === "new" ? `${product.name} was added.` : `${product.name} was updated.`);
            setEditing(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function ProductSheet({
  merchantId,
  product,
  close,
  onSaved,
}: {
  merchantId: string;
  product: Product | null;
  close: () => void;
  onSaved: (product: Product) => void;
}) {
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [price, setPrice] = useState(product ? (product.price_cents / 100).toFixed(2) : "");
  const [stock, setStock] = useState(product ? String(product.stock_count) : "0");
  const [originalStock, setOriginalStock] = useState(product?.stock_count ?? 0);
  const [active, setActive] = useState(product?.is_active ?? true);
  const [originalActive] = useState(product?.is_active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");

    const trimmedName = name.trim();
    const priceCents = parseZar(price);
    const stockCount = Number(stock);
    if (!trimmedName) {
      setError("Enter a product name.");
      return;
    }
    if (!price.trim() || priceCents === null || priceCents < 0 || priceCents > maximumInteger) {
      setError("Enter a valid price in rand.");
      return;
    }
    if (!stock.trim() || !Number.isInteger(stockCount) || stockCount < 0 || stockCount > maximumInteger) {
      setError("Enter a whole stock quantity of zero or more.");
      return;
    }

    const details = {
      name: trimmedName,
      description: description.trim() || null,
      price_cents: priceCents,
    };

    setBusy(true);
    try {
      if (!product) {
        const { data, error: requestError } = await supabase.from("products").insert({
          merchant_id: merchantId,
          ...details,
          stock_count: stockCount,
          is_active: active,
        }).select().single();
        if (requestError) throw requestError;
        onSaved(data);
        return;
      }

      const stockChanged = stockCount !== originalStock;
      const activeChanged = active !== originalActive;
      let query = supabase.from("products").update({
        ...details,
        ...(stockChanged ? { stock_count: stockCount } : {}),
        ...(activeChanged ? { is_active: active } : {}),
      }).eq("id", product.id).eq("merchant_id", merchantId);
      if (stockChanged) query = query.eq("stock_count", originalStock);
      if (activeChanged) query = query.eq("is_active", originalActive);

      const { data, error: requestError } = await query.select().maybeSingle();
      if (requestError) throw requestError;
      if (data) {
        onSaved(data);
        return;
      }

      const { data: current, error: reloadError } = await supabase.from("products")
        .select("stock_count,is_active")
        .eq("id", product.id)
        .eq("merchant_id", merchantId)
        .maybeSingle();
      if (reloadError) throw reloadError;
      if (current && stockChanged && current.stock_count !== originalStock) {
        setOriginalStock(current.stock_count);
        setStock(String(current.stock_count));
        throw new Error("Stock changed while you were editing. Review the current quantity and save again.");
      }
      throw new Error("Product availability changed. Close this editor, refresh the list, and try again.");
    } catch (problem: unknown) {
      setError(sellerError(problem, "Could not save the product. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={product ? "Edit product" : "Add product"} icon={product ? <Pencil size={21} /> : <Package size={22} />} close={close} busy={busy}>
      <form className="seller-sheet-form" onSubmit={save}>
        <div className="seller-sheet-content seller-form-stack">
          {error && <div className="notice notice-error" role="alert">{error}</div>}
          <label className="field">
            <span>Product name</span>
            <input name="name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="field">
            <span>Description <small>(optional)</small></span>
            <textarea name="description" rows={3} maxLength={2_000} value={description} onChange={(event) => setDescription(event.target.value)} />
          </label>
          <div className="seller-field-grid">
            <label className="field">
              <span>Price (ZAR)</span>
              <input name="price" inputMode="decimal" placeholder="0.00" required value={price} onChange={(event) => setPrice(event.target.value)} />
            </label>
            <label className="field">
              <span>Stock quantity</span>
              <input name="stock" type="number" min="0" max={maximumInteger} step="1" required value={stock} onChange={(event) => setStock(event.target.value)} />
            </label>
          </div>
          <label className="seller-active-field">
            <div>
              <strong>Active product</strong>
              <span>Make this product available for new checkout links.</span>
            </div>
            <input name="active" type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
          </label>
        </div>
        <footer className="seller-sheet-footer">
          <button className="button button-secondary" type="button" onClick={close} disabled={busy}>Cancel</button>
          <button className="button button-primary" type="submit" disabled={busy}>
            {busy ? "Saving…" : product ? "Save changes" : "Add product"}
          </button>
        </footer>
      </form>
    </Sheet>
  );
}
