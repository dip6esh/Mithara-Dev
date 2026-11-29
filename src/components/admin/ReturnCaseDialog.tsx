import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Minus, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { ModalBackdrop } from "../ModalBackdrop";
import { formatINR } from "../../lib/enquiry";
import {
  REFUND_METHODS,
  RETURN_REASONS,
  completeReturnRefund,
  createReturnCase,
  fetchCasesForOrder,
  refundableLeft,
  remainingQtyByItem,
  suggestedRefund,
  type RefundMethod,
  type ReturnCase,
  type ReturnReason,
  type ReturnResult,
} from "../../lib/returns";
import type { Order } from "../../lib/types";

const inputCls =
  "h-11 w-full rounded-xl border border-border bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-[#d39c54] focus:outline-none focus:ring-4 focus:ring-[#d39c54]/20";

function Shell({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <ModalBackdrop onClose={onClose}>
      <div className="admin-theme relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute top-4 right-4 flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
        >
          <X className="h-4 w-4" />
        </button>
        <h2 className="pr-8 font-serif text-2xl font-semibold text-foreground">{title}</h2>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        <div className="mt-5">{children}</div>
      </div>
    </ModalBackdrop>
  );
}

const Label = ({ children }: { children: React.ReactNode }) => (
  <label className="mb-1.5 block text-xs font-semibold text-foreground">{children}</label>
);

/* How the refund was paid: method buttons, plus a reference number where one exists (UPI, bank). */
export function RefundPayFields({
  method,
  onMethod,
  reference,
  onReference,
}: {
  method: RefundMethod | null;
  onMethod: (m: RefundMethod) => void;
  reference: string;
  onReference: (v: string) => void;
}) {
  const current = REFUND_METHODS.find((m) => m.value === method);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {REFUND_METHODS.map((m) => (
          <button
            key={m.value}
            type="button"
            onClick={() => onMethod(m.value)}
            className={`h-11 rounded-xl border text-sm font-semibold transition ${
              method === m.value
                ? "border-[#d39c54] bg-[#d39c54]/15 text-foreground"
                : "border-border bg-background text-muted-foreground hover:border-[#d39c54]/60"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      {current?.needsRef && (
        <div>
          <Label>{current.refLabel}</Label>
          <input
            value={reference}
            onChange={(e) => onReference(e.target.value)}
            placeholder="Copy it from your UPI / banking app"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={inputCls}
          />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/*  Record a return on an order                                                               */
/* ------------------------------------------------------------------------------------------ */

type PayMode = "now" | "door" | "later";
type RepLine = { name: string; variant: string; qty: number };

const choiceCls = (on: boolean) =>
  `min-h-11 rounded-xl border px-3 py-2 text-sm font-semibold transition ${
    on ? "border-[#282345] bg-[#282345] text-white" : "border-border bg-background text-muted-foreground hover:border-[#282345]/50"
  }`;

export function ReturnCaseDialog({
  order,
  onClose,
  onDone,
}: {
  order: Order;
  onClose: () => void;
  onDone: (result: ReturnResult) => void;
}) {
  const [cases, setCases] = useState<ReturnCase[] | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<ReturnReason | null>(null);
  const [notes, setNotes] = useState("");
  const [resolution, setResolution] = useState<"refund" | "replacement">("refund");
  const [pickup, setPickup] = useState(false);
  const [amountText, setAmountText] = useState("");
  const [amountTouched, setAmountTouched] = useState(false);
  const [payMode, setPayMode] = useState<PayMode>("now");
  const [method, setMethod] = useState<RefundMethod | null>(null);
  const [reference, setReference] = useState("");
  const [repLines, setRepLines] = useState<RepLine[]>([]);
  const [repEdited, setRepEdited] = useState(false);
  const [menuNames, setMenuNames] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const isDelivery = order.delivery_type === "delivery";

  useEffect(() => {
    let alive = true;
    fetchCasesForOrder(order.id)
      .then((c) => alive && setCases(c))
      .catch(() => alive && setCases([]));
    // Menu names, only to suggest while typing a different replacement item.
    supabase
      .from("products")
      .select("name")
      .neq("status", "deleted")
      .then(({ data }) => alive && setMenuNames(Array.from(new Set((data ?? []).map((p: { name: string }) => p.name))).sort()));
    return () => {
      alive = false;
    };
  }, [order.id]);

  const items = order.order_items ?? [];
  const remaining = useMemo(() => remainingQtyByItem(order, cases ?? []), [order, cases]);
  const left = useMemo(() => refundableLeft(order, cases ?? []), [order, cases]);

  const itemValue = items.reduce((s, i) => s + (qty[i.id] ?? 0) * i.unit_price, 0);
  const suggested = suggestedRefund(order, itemValue);
  const amount = amountTouched ? Number(amountText) : suggested;
  const chosenCount = items.reduce((s, i) => s + (qty[i.id] ?? 0), 0);

  // The replacement defaults to the same items that came back, until the staff member edits it.
  const sameAsReturned: RepLine[] = useMemo(
    () => items.filter((i) => (qty[i.id] ?? 0) > 0).map((i) => ({ name: i.name, variant: i.variant ?? "", qty: qty[i.id] })),
    [items, qty],
  );
  const lines = repEdited ? repLines : sameAsReturned;
  const editLines = (next: RepLine[]) => {
    setRepLines(next);
    setRepEdited(true);
  };

  const setItemQty = (id: string, next: number) => {
    const max = remaining[id] ?? 0;
    setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(max, next)) }));
  };

  const methodInfo = REFUND_METHODS.find((m) => m.value === method);
  const isRefund = resolution === "refund";
  const noMoneyLeft = isRefund && left <= 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (chosenCount === 0) return toast.error("Choose the item(s) that came back.");
    if (!reason) return toast.error("Choose a reason.");

    if (isRefund) {
      if (!Number.isFinite(amount) || amount <= 0) return toast.error("Enter the refund amount.");
      if (amount > left) return toast.error(`The most that can still be refunded on this order is ${formatINR(left)}.`);
      if (payMode === "now") {
        if (!method) return toast.error("Choose how the refund is being paid.");
        if (methodInfo?.needsRef && !reference.trim()) return toast.error(`Enter the ${methodInfo.refLabel.toLowerCase()}.`);
      }
    } else {
      const clean = lines.filter((l) => l.name.trim());
      if (clean.length === 0) return toast.error("Add the item(s) to send as a replacement.");
      if (clean.some((l) => l.qty < 1)) return toast.error("Each replacement item needs a quantity.");
    }

    setBusy(true);
    try {
      const result = await createReturnCase({
        orderId: order.id,
        reason,
        notes: notes.trim(),
        items: items.filter((i) => (qty[i.id] ?? 0) > 0).map((i) => ({ order_item_id: i.id, qty: qty[i.id] })),
        amount,
        resolution,
        pickup: pickup && isDelivery,
        refundAtDoor: isRefund && pickup && isDelivery && payMode === "door",
        refundMethod: isRefund && payMode === "now" ? method : null,
        refundReference: isRefund && payMode === "now" ? reference.trim() : undefined,
        replacementItems: isRefund
          ? undefined
          : lines.filter((l) => l.name.trim()).map((l) => ({ name: l.name.trim(), variant: l.variant.trim() || undefined, qty: l.qty })),
      });
      if (result.resolution === "replacement") {
        toast.success(`Replacement ${result.replacement_order_number} sent to the kitchen (${result.case_number})`);
      } else {
        toast.success(
          result.status === "completed"
            ? `Refund of ${formatINR(result.amount)} recorded · credit note ${result.credit_note_number}`
            : result.refund_at_door
              ? `Saved: the delivery person will pay ${formatINR(result.amount)} at the door (${result.case_number})`
              : `Refund of ${formatINR(result.amount)} saved as pending (${result.case_number})`,
        );
      }
      onDone(result);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not record this");
    } finally {
      setBusy(false);
    }
  };

  const submitLabel = !isRefund
    ? "Send replacement to the kitchen"
    : payMode === "now"
      ? `Refund ${amount > 0 ? formatINR(amount) : ""} and issue credit note`
      : payMode === "door"
        ? "Save: delivery person refunds at the door"
        : "Save as pending refund";

  return (
    <Shell title="Refund / replace" subtitle={`${order.order_number} · ${order.customer_name} · paid ${formatINR(order.total_inr)}`} onClose={onClose}>
      {cases === null ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <div>
            <Label>Which items came back? (tap + for each one)</Label>
            <ul className="space-y-2">
              {items.map((i) => {
                const max = remaining[i.id] ?? 0;
                const q = qty[i.id] ?? 0;
                return (
                  <li
                    key={i.id}
                    className={`flex items-center gap-3 rounded-2xl border p-3 ${
                      q > 0 ? "border-[#d39c54] bg-[#d39c54]/10" : "border-border bg-background"
                    } ${max === 0 ? "opacity-50" : ""}`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {i.name}
                        {i.variant ? <span className="font-normal text-muted-foreground"> ({i.variant})</span> : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatINR(i.unit_price)} each · ordered {i.qty}
                        {max < i.qty ? ` · ${i.qty - max} already handled` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={q === 0}
                        onClick={() => setItemQty(i.id, q - 1)}
                        aria-label={`Fewer ${i.name}`}
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-foreground disabled:opacity-40"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="w-6 text-center text-sm font-semibold tabular-nums text-foreground">{q}</span>
                      <button
                        type="button"
                        disabled={q >= max}
                        onClick={() => setItemQty(i.id, q + 1)}
                        aria-label={`More ${i.name}`}
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-foreground disabled:opacity-40"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div>
            <Label>Reason</Label>
            <div className="grid grid-cols-2 gap-2">
              {RETURN_REASONS.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setReason(r.value)}
                  title={r.hint}
                  className={`min-h-11 rounded-xl border px-3 py-2 text-left text-sm font-semibold transition ${
                    reason === r.value
                      ? "border-[#d39c54] bg-[#d39c54]/15 text-foreground"
                      : "border-border bg-background text-muted-foreground hover:border-[#d39c54]/60"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <Label>Note (optional)</Label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              maxLength={500}
              placeholder="e.g. customer sent a photo, box was leaking"
              className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-[#d39c54] focus:outline-none focus:ring-4 focus:ring-[#d39c54]/20"
            />
          </div>

          <div>
            <Label>What does the customer get?</Label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setResolution("refund")} className={choiceCls(isRefund)}>
                Refund
              </button>
              <button type="button" onClick={() => setResolution("replacement")} className={choiceCls(!isRefund)}>
                Replacement
              </button>
            </div>
            {noMoneyLeft && (
              <p className="mt-2 text-xs text-amber-700">This order has no money left to refund. You can still send a replacement.</p>
            )}
          </div>

          {isDelivery && (
            <div>
              <Label>Collect the old item from the customer's address?</Label>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setPickup(true)} className={choiceCls(pickup)}>
                  Yes, send a pickup
                </button>
                <button type="button" onClick={() => setPickup(false)} className={choiceCls(!pickup)}>
                  No pickup needed
                </button>
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Returned food is not put back in stock; a pickup is only so the item is taken back from the customer.
              </p>
            </div>
          )}

          {isRefund ? (
            <>
              <div>
                <Label>Refund amount (₹)</Label>
                <input
                  inputMode="decimal"
                  value={amountTouched ? amountText : suggested ? String(suggested) : ""}
                  onChange={(e) => {
                    setAmountTouched(true);
                    setAmountText(e.target.value.replace(/[^0-9.]/g, ""));
                  }}
                  placeholder="0"
                  className={inputCls}
                />
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Worked out from the items{order.tax_inr && !order.tax_inclusive ? " plus tax" : ""}. You can change it. At most {formatINR(left)} can still be refunded on this order.
                </p>
              </div>

              <div>
                <Label>Paying the refund</Label>
                <div className={`mb-3 grid gap-2 ${pickup && isDelivery ? "grid-cols-3" : "grid-cols-2"}`}>
                  <button type="button" onClick={() => setPayMode("now")} className={choiceCls(payMode === "now")}>
                    Pay it now
                  </button>
                  {pickup && isDelivery && (
                    <button type="button" onClick={() => setPayMode("door")} className={choiceCls(payMode === "door")}>
                      At the door
                    </button>
                  )}
                  <button type="button" onClick={() => setPayMode("later")} className={choiceCls(payMode === "later")}>
                    Pay it later
                  </button>
                </div>
                {payMode === "now" && (
                  <RefundPayFields method={method} onMethod={setMethod} reference={reference} onReference={setReference} />
                )}
                {payMode === "door" && (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    The delivery person pays {amount > 0 ? formatINR(amount) : "the refund"} to the customer when they collect the item, and records
                    whether it came from the cash they collected, their own cash, or their personal UPI. You settle up with them later in <b>Returns</b>.
                  </p>
                )}
                {payMode === "later" && (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    It's saved as “Refund pending”. When the money has been sent, open <b>Returns</b> and mark it paid with the reference number.
                  </p>
                )}
              </div>
            </>
          ) : (
            <div>
              <Label>Replacement items</Label>
              <ul className="space-y-2">
                {lines.map((l, idx) => (
                  <li key={idx} className="flex items-center gap-2">
                    <input
                      list="mithara-menu-names"
                      value={l.name}
                      onChange={(e) => editLines(lines.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                      placeholder="Item name"
                      className={`${inputCls} min-w-0 flex-1`}
                    />
                    <input
                      inputMode="numeric"
                      value={l.qty}
                      onChange={(e) =>
                        editLines(lines.map((x, i) => (i === idx ? { ...x, qty: Math.max(0, Math.min(50, Number(e.target.value.replace(/\D/g, "")) || 0)) } : x)))
                      }
                      aria-label="Quantity"
                      className={`${inputCls} w-16 text-center`}
                    />
                    <button
                      type="button"
                      onClick={() => editLines(lines.filter((_, i) => i !== idx))}
                      aria-label="Remove item"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground hover:border-rose-400 hover:text-rose-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
              <datalist id="mithara-menu-names">
                {menuNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => editLines([...lines, { name: "", variant: "", qty: 1 }])}
                  className="text-xs font-semibold text-[#b9772a] hover:underline"
                >
                  + Add another item
                </button>
                {repEdited && (
                  <button type="button" onClick={() => setRepEdited(false)} className="text-xs font-semibold text-muted-foreground hover:underline">
                    Same as the returned items
                  </button>
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                A free order tagged <b>REPLACEMENT</b> goes to the kitchen and, for delivery orders, to the delivery team. It is not counted as a sale and
                gets no invoice. If the item is sold out for today, raise its stock in Menu Control first.
              </p>
            </div>
          )}

          <button
            type="submit"
            disabled={busy || noMoneyLeft && isRefund}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#282345] text-sm font-semibold text-white transition hover:bg-[#1c1733] disabled:opacity-60"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <Check className="h-4 w-4 text-[#ebb976]" />
                {submitLabel}
              </>
            )}
          </button>
          <p className="text-center text-xs text-muted-foreground">
            The original invoice stays as it is. A credit note is issued once a refund is paid.
          </p>
        </form>
      )}
    </Shell>
  );
}

/* ------------------------------------------------------------------------------------------ */
/*  Mark a pending refund as paid                                                             */
/* ------------------------------------------------------------------------------------------ */

export function PayRefundDialog({
  caseRow,
  onClose,
  onDone,
}: {
  caseRow: ReturnCase;
  onClose: () => void;
  onDone: (result: ReturnResult) => void;
}) {
  const [method, setMethod] = useState<RefundMethod | null>(null);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const info = REFUND_METHODS.find((m) => m.value === method);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!method) return toast.error("Choose how the refund was paid.");
    if (info?.needsRef && !reference.trim()) return toast.error(`Enter the ${info.refLabel.toLowerCase()}.`);
    setBusy(true);
    try {
      const result = await completeReturnRefund({ caseId: caseRow.id, method, reference: reference.trim(), notes: note.trim() });
      toast.success(`Refund recorded · credit note ${result.credit_note_number}`);
      onDone(result);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not record the refund");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell
      title={`Refund ${formatINR(caseRow.amount_inr)}`}
      subtitle={`${caseRow.case_number} · ${caseRow.order_number} · ${caseRow.customer_name}`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-5">
        <div>
          <Label>How was it paid?</Label>
          <RefundPayFields method={method} onMethod={setMethod} reference={reference} onReference={setReference} />
        </div>
        <div>
          <Label>Note (optional)</Label>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className={inputCls} />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#282345] text-sm font-semibold text-white transition hover:bg-[#1c1733] disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Mark refund as paid"}
        </button>
      </form>
    </Shell>
  );
}
