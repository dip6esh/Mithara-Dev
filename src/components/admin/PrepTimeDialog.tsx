import { useState } from "react";
import { createPortal } from "react-dom";
import { ModalBackdrop } from "../ModalBackdrop";
import { formatPrepTime } from "../../lib/kitchen";
import { PrepTimePicker } from "./PrepTimePicker";

/**
 * "Accept order" box for the kitchen: pick (or type) how long the food will take, in minutes or hours.
 * The same box is used to change the time on an order that is already being prepared.
 * Nothing is saved until the kitchen confirms, and an order stays un-accepted (invisible to delivery staff) until then.
 */
export function PrepTimeDialog({
  orderNumber,
  mode,
  initialMinutes,
  busy = false,
  onConfirm,
  onClose,
}: {
  orderNumber: string;
  mode: "accept" | "change";
  initialMinutes?: number | null;
  busy?: boolean;
  onConfirm: (minutes: number) => void;
  onClose: () => void;
}) {
  const [minutes, setMinutes] = useState<number | null>(initialMinutes ?? null);

  const accept = mode === "accept";

  return createPortal(
    <ModalBackdrop onClose={onClose}>
      <div className="adm-modal w-full max-w-md overflow-hidden rounded-3xl border border-neutral-800 bg-neutral-900 text-neutral-200 shadow-2xl">
        <div className="border-b border-neutral-800 px-6 py-5">
          <h2 className="font-serif text-xl font-bold leading-snug tracking-tight text-neutral-100">
            {accept ? `Accept order #${orderNumber}` : `Change time for #${orderNumber}`}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-neutral-400">
            {accept
              ? "How long until the food is ready? Delivery staff only see this order once you accept it. It stays in New until you start preparing."
              : "How much longer until the food is ready? The time counts from now."}
          </p>
        </div>

        <div className="px-6 pt-5">
          <PrepTimePicker value={minutes} onChange={setMinutes} />
          <p className="mt-3 text-sm text-neutral-400" aria-live="polite">
            {minutes === null ? "Pick how long this order will take." : `Everyone will see: Ready in ~${formatPrepTime(minutes)}`}
          </p>
        </div>

        <div className="mt-5 flex flex-col-reverse gap-2 border-t border-neutral-800 px-6 py-4 sm:flex-row sm:justify-end">
          <button
            onClick={onClose}
            disabled={busy}
            className="rounded-xl border border-neutral-700 px-5 py-2.5 text-sm font-semibold text-neutral-200 transition-colors hover:bg-neutral-800 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            onClick={() => minutes !== null && onConfirm(minutes)}
            disabled={busy || minutes === null}
            className="rounded-xl bg-amber-500 px-6 py-2.5 text-sm font-bold text-gold-foreground shadow-md shadow-amber-500/20 transition-colors hover:bg-amber-400 disabled:opacity-50"
          >
            {busy ? "Working…" : accept ? "Accept order" : "Save new time"}
          </button>
        </div>
      </div>
    </ModalBackdrop>,
    document.body,
  );
}
