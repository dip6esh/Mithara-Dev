import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ModalBackdrop } from "../ModalBackdrop";
import type { Order } from "../../lib/types";
import {
  CANCEL_REASONS,
  REFUND_METHODS,
  cancelErrorMessage,
  cancelOrder,
  payCancellationRefund,
  type CancelReason,
  type RefundMethod,
} from "../../lib/cancellations";

const inr = (n: number) => "₹" + n.toLocaleString("en-IN");

const field =
  "w-full rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-200 focus:border-amber-500 focus:outline-none";

/** A tappable choice (one of several) used for reasons and refund methods. */
function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`rounded-xl border px-3 py-2 text-left text-sm transition-colors ${
        on
          ? "border-amber-500 bg-amber-500/10 font-semibold text-neutral-100"
          : "border-neutral-800 bg-neutral-950/40 text-neutral-300 hover:border-neutral-700"
      }`}
    >
      {children}
    </button>
  );
}

function MethodFields({
  method,
  setMethod,
  reference,
  setReference,
}: {
  method: RefundMethod | null;
  setMethod: (m: RefundMethod) => void;
  reference: string;
  setReference: (v: string) => void;
}) {
  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1.5 text-xs text-neutral-400">How was it paid back?</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {REFUND_METHODS.map((m) => (
            <Choice key={m.value} on={method === m.value} onClick={() => setMethod(m.value)}>
              {m.label}
            </Choice>
          ))}
        </div>
      </div>
      <div>
        <label htmlFor="refund-reference" className="mb-1 block text-xs text-neutral-400">
          Reference (optional)
        </label>
        <input
          id="refund-reference"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="e.g. UPI transaction ID"
          className={field}
        />
      </div>
    </div>
  );
}

/**
 * "Cancel order": why, whether the food was already made, and what happens to a paid customer's money.
 * Everything is saved together in one call, so an order can never end up cancelled without a reason or a refund decision.
 */
export function CancelOrderDialog({
  order,
  hasInvoice,
  onClose,
  onDone,
}: {
  order: Order;
  hasInvoice: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState<CancelReason | null>(null);
  const [note, setNote] = useState("");
  const [foodMade, setFoodMade] = useState(false);
  const [refundNow, setRefundNow] = useState<boolean | null>(null);
  const [method, setMethod] = useState<RefundMethod | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);

  const paid = order.payment_status === "paid";
  const kitchenStarted =
    order.status === "new" && (!!order.accepted_at || order.kitchen_status === "preparing" || order.kitchen_status === "ready");
  const riderHasIt = order.status === "new" && !!order.out_for_delivery_by;
  const handedOver = order.status === "completed";

  const ready = !!reason && (!paid || refundNow !== null) && (refundNow !== true || !!method);

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await cancelOrder({
        orderId: order.id,
        reason: reason!,
        note: note.trim() || undefined,
        foodMade: kitchenStarted ? foodMade : false,
        refundNow: paid ? refundNow === true : false,
        method: method ?? undefined,
        reference: reference.trim() || undefined,
      });
      toast.success(
        paid
          ? refundNow
            ? `Order ${order.order_number} cancelled and refund recorded`
            : `Order ${order.order_number} cancelled. Refund of ${inr(order.total_inr)} is due`
          : `Order ${order.order_number} cancelled`,
      );
      onDone();
    } catch (e) {
      toast.error(cancelErrorMessage(e, "Could not cancel the order"));
      setBusy(false);
    }
  };

  return (
    <ModalBackdrop onClose={() => (busy ? undefined : onClose())}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-title"
        className="adm-modal relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-neutral-800 bg-neutral-900 p-6 text-neutral-200 shadow-2xl"
      >
        <h2 id="cancel-title" className="font-serif text-xl font-bold text-neutral-100">
          Cancel order {order.order_number}?
        </h2>
        <p className="mt-1 text-sm text-neutral-400">
          {order.customer_name} · {inr(order.total_inr)} · {paid ? "Paid" : "Not paid"}
        </p>

        {(riderHasIt || handedOver) && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">
            {riderHasIt
              ? `${order.out_for_delivery_by_name || "A delivery person"} has already taken this order. They will be told to bring it back.`
              : "This order was already handed over. If the customer is returning food or wants an exchange, use Return / refund on the order instead."}
          </div>
        )}

        <div className="mt-5">
          <p className="mb-1.5 text-sm font-semibold text-neutral-100">Why is it being cancelled?</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CANCEL_REASONS.map((r) => (
              <Choice key={r.value} on={reason === r.value} onClick={() => setReason(r.value)}>
                {r.label}
              </Choice>
            ))}
          </div>
          <label htmlFor="cancel-note" className="mb-1 mt-3 block text-xs text-neutral-400">
            Note (optional)
          </label>
          <input
            id="cancel-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Anything worth remembering"
            className={field}
          />
        </div>

        {kitchenStarted && (
          <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border border-neutral-800 bg-neutral-950/40 px-3.5 py-2.5 text-sm">
            <input
              type="checkbox"
              checked={foodMade}
              onChange={(e) => setFoodMade(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-amber-500"
            />
            <span>
              <span className="font-medium text-neutral-100">The food was already made</span>
              <span className="block text-xs text-neutral-400">It stays out of stock instead of going back on sale.</span>
            </span>
          </label>
        )}

        {paid && (
          <div className="mt-5">
            <p className="mb-1.5 text-sm font-semibold text-neutral-100">Refund {inr(order.total_inr)} to the customer?</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Choice on={refundNow === true} onClick={() => setRefundNow(true)}>
                Refund now
                <span className="block text-xs font-normal text-neutral-400">I have paid it back</span>
              </Choice>
              <Choice on={refundNow === false} onClick={() => setRefundNow(false)}>
                Refund later
                <span className="block text-xs font-normal text-neutral-400">Keep it as &quot;Refund due&quot;</span>
              </Choice>
            </div>
            {refundNow === true && (
              <div className="mt-3">
                <MethodFields method={method} setMethod={setMethod} reference={reference} setReference={setReference} />
              </div>
            )}
          </div>
        )}

        <div className="mt-5 rounded-xl border border-neutral-800 bg-neutral-950/40 px-3.5 py-2.5 text-xs leading-relaxed text-neutral-400">
          <p className="mb-1 font-semibold text-neutral-300">What happens</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {kitchenStarted && <li>The kitchen is told to stop preparing it.</li>}
            <li>
              {kitchenStarted && foodMade
                ? "Stock is not given back (the food was made)."
                : "The items go back into today's stock."}
            </li>
            {paid && hasInvoice && <li>The invoice stays on record, marked Cancelled.</li>}
            {paid && <li>{refundNow ? "The refund is recorded now." : "The order shows \u201CRefund due\u201D until you record the refund."}</li>}
            {!paid && <li>Nothing was paid, so there is nothing to refund.</li>}
          </ul>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-xl border border-neutral-700 px-4 py-2.5 text-sm font-semibold text-neutral-200 hover:bg-neutral-800 disabled:opacity-60"
          >
            Keep order
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!ready || busy}
            className="rounded-xl bg-rose-500 px-4 py-2.5 text-sm font-bold text-white shadow-md hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Cancelling…" : "Cancel order"}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

/** Record that a pending refund has now been paid to the customer. */
export function PayRefundDialog({
  order,
  amount,
  onClose,
  onDone,
}: {
  order: Order;
  amount: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [method, setMethod] = useState<RefundMethod | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!method || busy) return;
    setBusy(true);
    try {
      await payCancellationRefund(order.id, method, reference.trim() || undefined);
      toast.success(`Refund of ${inr(amount)} recorded`);
      onDone();
    } catch (e) {
      toast.error(cancelErrorMessage(e, "Could not record the refund"));
      setBusy(false);
    }
  };

  return (
    <ModalBackdrop onClose={() => (busy ? undefined : onClose())}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="refund-title"
        className="adm-modal relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-neutral-800 bg-neutral-900 p-6 text-neutral-200 shadow-2xl"
      >
        <h2 id="refund-title" className="font-serif text-xl font-bold text-neutral-100">
          Record refund of {inr(amount)}
        </h2>
        <p className="mt-1 text-sm text-neutral-400">
          Order {order.order_number} · {order.customer_name}
        </p>
        <div className="mt-5">
          <MethodFields method={method} setMethod={setMethod} reference={reference} setReference={setReference} />
        </div>
        <p className="mt-4 text-xs text-neutral-500">Only record this after the money has actually been paid back.</p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-xl border border-neutral-700 px-4 py-2.5 text-sm font-semibold text-neutral-200 hover:bg-neutral-800 disabled:opacity-60"
          >
            Not yet
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!method || busy}
            className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-gold-foreground shadow-md shadow-amber-500/20 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Saving…" : "Record refund"}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
