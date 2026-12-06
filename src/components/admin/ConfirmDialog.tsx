import { useEffect, useRef } from "react";
import { AlertTriangle, HelpCircle } from "lucide-react";
import { MODAL_CARD, ModalHeader, btn } from "./ui";

/**
 * A plain confirmation box for admin actions: says what is about to happen, in short points,
 * and asks for a clear yes or no. Replaces the browser's bare confirm() popup.
 *
 * It sits on top of other admin modals (e.g. the order details), so while it is open it tells
 * ModalBackdrop to ignore Escape (via a flag on <body>) so only this box closes.
 */
export function ConfirmDialog({
  title,
  intro,
  effects = [],
  confirmLabel,
  cancelLabel = "Go back",
  tone = "default",
  busy = false,
  onConfirm,
  onClose,
}: {
  title: string;
  intro?: string;
  effects?: string[];
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    document.body.dataset.confirmOpen = "1";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      delete document.body.dataset.confirmOpen;
    };
  }, []);

  const danger = tone === "danger";

  // Keep money amounts together on one line (e.g. "₹2,032") so they never break across lines.
  const titleParts = title.split(/(₹\s?[\d,]+(?:\.\d+)?)/g);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      className="adm-backdrop fixed inset-0 z-[70] flex items-center justify-center bg-[#1c1733]/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`${MODAL_CARD} max-w-md`}>
        <ModalHeader
          icon={danger ? AlertTriangle : HelpCircle}
          titleId="confirm-title"
          title={titleParts.map((part, i) =>
            i % 2 === 1 ? (
              <span key={i} className="whitespace-nowrap tabular-nums">
                {part}
              </span>
            ) : (
              <span key={i}>{part}</span>
            ),
          )}
          subtitle={intro}
        />

        {effects.length > 0 && (
          <div className="px-5 pt-4 sm:px-6">
            <h3 className="mb-2 text-[13px] font-semibold text-foreground">What will happen</h3>
            <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              {effects.map((t, i) => (
                <li key={t} className="flex items-start gap-3 px-3.5 py-2.5 text-sm leading-relaxed text-foreground">
                  <span
                    className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-muted-foreground"
                    aria-hidden="true"
                  >
                    {i + 1}
                  </span>
                  <span>{t}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Footer: buttons, full width on phones */}
        <div className="mt-4 flex flex-col-reverse gap-2 border-t border-border px-5 py-3.5 sm:flex-row sm:justify-end sm:px-6">
          <button autoFocus onClick={onClose} disabled={busy} className={btn.secondary}>
            {cancelLabel}
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            className={danger ? `${btn.primary} !bg-rose-600 hover:!bg-rose-700` : btn.primary}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
