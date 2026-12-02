import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ModalBackdrop } from "../ModalBackdrop";
import { MAX_PREP_MIN, PREP_PRESETS, formatPrepTime, toPrepMinutes, type PrepUnit } from "../../lib/kitchen";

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
  const [picked, setPicked] = useState<number | null>(initialMinutes ?? null);
  const [custom, setCustom] = useState("");
  const [unit, setUnit] = useState<PrepUnit>("min");

  // A typed value wins over a quick choice; clearing the box goes back to the chosen button.
  const typed = custom.trim() === "" ? null : Number(custom);
  const customMinutes = typed === null ? null : toPrepMinutes(typed, unit);
  const customInvalid = typed !== null && customMinutes === null;
  const minutes = typed !== null ? customMinutes : picked;

  const hint = useMemo(() => {
    if (customInvalid) return `Enter a time between 1 minute and ${MAX_PREP_MIN / 60} hours.`;
    if (minutes === null) return "Pick how long this order will take.";
    return `Everyone will see: Ready in ~${formatPrepTime(minutes)}`;
  }, [customInvalid, minutes]);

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
              ? "How long until the food is ready? Delivery staff only see this order once you accept it."
              : "How much longer until the food is ready? The time counts from now."}
          </p>
        </div>

        <div className="px-6 pt-5">
          <div className="grid grid-cols-4 gap-2">
            {PREP_PRESETS.map((m) => {
              const on = typed === null && picked === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setPicked(m);
                    setCustom("");
                  }}
                  className={`rounded-xl border px-2 py-2.5 text-sm font-semibold transition-colors ${
                    on
                      ? "border-amber-400 bg-amber-500 text-gold-foreground"
                      : "border-neutral-700 text-neutral-200 hover:bg-neutral-800"
                  }`}
                >
                  {formatPrepTime(m)}
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex items-center gap-3">
            <span className="h-px flex-1 bg-neutral-800" />
            <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-neutral-500">or type a time</span>
            <span className="h-px flex-1 bg-neutral-800" />
          </div>

          <div className="mt-3 flex gap-2">
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              placeholder={unit === "hr" ? "e.g. 1.5" : "e.g. 25"}
              aria-label="Preparation time"
              className="min-w-0 flex-1 rounded-xl border border-neutral-700 bg-neutral-950 px-4 py-2.5 text-sm text-neutral-100 outline-none focus:border-amber-400"
            />
            <div className="inline-flex overflow-hidden rounded-xl border border-neutral-700" role="group" aria-label="Unit">
              {(["min", "hr"] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUnit(u)}
                  aria-pressed={unit === u}
                  className={`px-4 text-sm font-semibold transition-colors ${
                    unit === u ? "bg-neutral-700 text-neutral-100" : "text-neutral-400 hover:bg-neutral-800"
                  }`}
                >
                  {u === "min" ? "Minutes" : "Hours"}
                </button>
              ))}
            </div>
          </div>

          <p className={`mt-3 text-sm ${customInvalid ? "text-rose-400" : "text-neutral-400"}`} aria-live="polite">
            {hint}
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
            {busy ? "Working…" : accept ? "Accept & start preparing" : "Save new time"}
          </button>
        </div>
      </div>
    </ModalBackdrop>,
    document.body,
  );
}
