import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import type { OrderStatus } from "../lib/types";
import { statusLabels } from "../lib/whatsapp";

export function StatusPill({ status }: { status: OrderStatus }) {
  return (
    <span className={`seller-pill seller-pill--${status}`}>
      <span className="seller-pill-dot" aria-hidden="true" />
      {statusLabels[status]}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="seller-empty">
      <div className="seller-empty-icon" aria-hidden="true">{icon}</div>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function Sheet({
  title,
  icon,
  close,
  busy = false,
  children,
}: {
  title: string;
  icon: ReactNode;
  close: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      className="seller-sheet"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="seller-sheet-shell">
        <header className="seller-sheet-header">
          <div className="seller-sheet-heading">
            <div className="seller-sheet-icon" aria-hidden="true">{icon}</div>
            <h2 id={headingId}>{title}</h2>
          </div>
          <button
            type="button"
            className="button button-ghost seller-icon-button"
            aria-label="Close"
            onClick={close}
            disabled={busy}
          >
            <X size={21} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
