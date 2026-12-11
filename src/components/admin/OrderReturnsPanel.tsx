import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { FileText, PackageCheck, Undo2 } from "lucide-react";
import { formatINR } from "../../lib/enquiry";
import {
  METHOD_LABEL,
  REASON_LABEL,
  awaitingStoreReceipt,
  caseStatusLabel,
  fetchCasesForOrder,
  remainingQtyByItem,
  type ReturnCase,
} from "../../lib/returns";
import type { Order } from "../../lib/types";
import { ReturnCaseDialog } from "./ReturnCaseDialog";
import { ReceiveAtStoreDialog } from "./ReceiveAtStoreDialog";
import { ReturnProgress } from "./ReturnProgress";
import { useReturnsRealtime } from "../../hooks/useAdminOrders";

/**
 * Inside an order's detail window (paid and handed over): its refunds so far, and a button to record a
 * new return / refund. Shown to the Owner, Managers and the Counter only (the parent decides).
 */
export function OrderReturnsPanel({ order, onChanged }: { order: Order; onChanged?: () => void }) {
  const [cases, setCases] = useState<ReturnCase[]>([]);
  const [open, setOpen] = useState(false);
  const [receiving, setReceiving] = useState<ReturnCase | null>(null);

  const load = useCallback(() => {
    fetchCasesForOrder(order.id)
      .then(setCases)
      .catch(() => setCases([]));
  }, [order.id]);

  useEffect(() => {
    load();
  }, [load]);

  // A refund paid, an item collected or a replacement handed over elsewhere shows up here at once.
  useReturnsRealtime(load);

  // Something can still be refunded or replaced while any item has quantity left.
  const anyLeft = Object.values(remainingQtyByItem(order, cases)).some((q) => q > 0);
  const live = cases.filter((c) => c.status !== "cancelled");

  return (
    <div className="mt-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-neutral-100">After-sale: returns, refunds &amp; replacements</p>
          <p className="text-xs text-neutral-400">
            {live.length === 0 ? "No return on this order." : `${live.length} case${live.length > 1 ? "s" : ""} on this order`}
          </p>
        </div>
        <button
          type="button"
          disabled={!anyLeft}
          onClick={() => setOpen(true)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-400/50 px-3.5 py-1.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-400/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Undo2 className="h-3.5 w-3.5" />
          Refund / replace / exchange
        </button>
      </div>

      {cases.length > 0 && (
        <ul className="mt-3 space-y-2">
          {cases.map((c) => (
            <li key={c.id} className="rounded-lg border border-neutral-800 bg-neutral-950/40 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-neutral-100">
                  {c.case_number} · {c.resolution === "replacement" ? "Replacement" : c.resolution === "exchange" ? "Exchange" : formatINR(c.amount_inr)}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                    c.status === "completed"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : c.status === "pending_refund"
                        ? "bg-neutral-800/60 text-neutral-300"
                        : "bg-neutral-700/60 text-neutral-300"
                  }`}
                >
                  {caseStatusLabel(c)}
                </span>
              </div>
              <p className="mt-1 text-neutral-400">
                {REASON_LABEL[c.reason]} ·{" "}
                {(c.order_return_items ?? []).map((i) => `${i.qty}× ${i.name}`).join(", ")}
              </p>
              <ReturnProgress c={c} tone="dark" />
              {c.resolution === "replacement" && (
                <p className="mt-1 text-neutral-400">
                  New order {c.replacement?.order_number ?? "—"}
                  {c.status === "pending_replacement" ? " · waiting to be delivered" : ""}
                </p>
              )}
              {c.resolution === "exchange" && (
                <p className="mt-1 text-neutral-400">
                  New order {c.exchange?.order_number ?? "—"} · credit {formatINR(c.amount_inr)}
                  {Number(c.exchange_difference ?? 0) !== 0
                    ? ` · ${Number(c.exchange_difference) > 0 ? "customer pays" : "shop refunds"} ${formatINR(Math.abs(Number(c.exchange_difference)))}`
                    : ""}
                  {c.status === "pending_exchange" ? " · waiting to be delivered" : ""}
                </p>
              )}
              {c.pickup_required && c.status !== "cancelled" && (
                <p className="mt-1 text-neutral-400">
                  Old item pickup:{" "}
                  {c.pickup_status === "picked_up"
                    ? `collected${c.pickup_by_name ? ` by ${c.pickup_by_name}` : ""}`
                    : "waiting for the delivery team"}
                </p>
              )}
              {/* The step that used to be hard to find: the rider has the item, the store has to confirm it arrived. */}
              {awaitingStoreReceipt(c) && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2">
                  <p className="text-amber-200">
                    Item collected{c.pickup_by_name ? ` by ${c.pickup_by_name}` : ""}. Waiting to be received at the store.
                  </p>
                  <button
                    type="button"
                    onClick={() => setReceiving(c)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-[#1c1733] transition hover:bg-amber-300"
                  >
                    <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    Item received at store
                  </button>
                </div>
              )}
              {c.refund_at_door && c.status === "pending_refund" && (
                <p className="mt-1 text-neutral-400">To be refunded on delivery by the delivery person.</p>
              )}
              {c.status === "completed" && c.resolution === "exchange" && c.credit_notes?.[0] && (
                <p className="mt-1 text-neutral-400">
                  <Link
                    to="/credit-note/$creditNoteId"
                    params={{ creditNoteId: c.credit_notes[0].id }}
                    className="inline-flex items-center gap-1 font-semibold text-amber-300 hover:underline"
                  >
                    <FileText className="h-3 w-3" />
                    {c.credit_notes[0].credit_note_number}
                  </Link>
                </p>
              )}
              {c.status === "completed" && c.resolution === "refund" && (
                <p className="mt-1 text-neutral-400">
                  Paid by {c.order_refunds?.[0] ? METHOD_LABEL[c.order_refunds[0].method] : "—"}
                  {c.order_refunds?.[0]?.reference ? ` (${c.order_refunds[0].reference})` : ""}
                  {c.order_refunds?.[0]?.paid_from && c.order_refunds[0].paid_from !== "business"
                    ? ` · by ${c.order_refunds[0].paid_by_name ?? "delivery"} on delivery`
                    : ""}
                  {c.credit_notes?.[0] && (
                    <>
                      {" · "}
                      <Link
                        to="/credit-note/$creditNoteId"
                        params={{ creditNoteId: c.credit_notes[0].id }}
                        className="inline-flex items-center gap-1 font-semibold text-amber-300 hover:underline"
                      >
                        <FileText className="h-3 w-3" />
                        {c.credit_notes[0].credit_note_number}
                      </Link>
                    </>
                  )}
                </p>
              )}
              {c.status === "pending_refund" && !c.refund_at_door && (
                <p className="mt-1 text-neutral-400">Waiting to be paid — see Returns.</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {receiving && (
        <ReceiveAtStoreDialog
          caseId={receiving.id}
          caseNumber={receiving.case_number}
          orderNumber={receiving.order_number}
          customerName={receiving.customer_name}
          collectedBy={receiving.pickup_by_name ?? null}
          onClose={() => setReceiving(null)}
          onDone={() => {
            setReceiving(null);
            load();
            onChanged?.();
          }}
        />
      )}

      {open && (
        <ReturnCaseDialog
          order={order}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            load();
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}
