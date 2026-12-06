import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Minus, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { ModalBackdrop } from "../ModalBackdrop";
import { previewTax, useStoreSettings } from "../../lib/settings";
import { formatINR } from "../../lib/enquiry";
import {
  REFUND_METHODS,
  RETURN_REASONS,
  completeReturnRefund,
  createReturnCase,
  fetchCasesForOrder,
  fetchMenuChoices,
  refundableLeft,
  remainingQtyByItem,
  suggestedRefund,
  type MenuChoice,
  type RefundMethod,
  type ReturnCase,
  type ReturnReason,
  type ReturnResult,
} from "../../lib/returns";
import type { Order } from "../../lib/types";

export const inputCls =
  "h-11 w-full rounded-xl border border-border bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-[#d39c54] focus:outline-none focus:ring-4 focus:ring-[#d39c54]/20";

export function Shell({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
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
        <h2 className="pr-8 text-xl font-semibold tracking-tight text-foreground">{title}</h2>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        <div className="mt-5">{children}</div>
      </div>
    </ModalBackdrop>
  );
}

export const Label = ({ children }: { children: React.ReactNode }) => (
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
type XLine = { key: string; name: string; variant: string | null; price: number; qty: number };
type Resolution = "refund" | "replacement" | "exchange";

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
  const settings = useStoreSettings();
  const [cases, setCases] = useState<ReturnCase[] | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<ReturnReason | null>(null);
  const [notes, setNotes] = useState("");
  const [resolution, setResolution] = useState<Resolution>("refund");
  const [pickup, setPickup] = useState(false);
  const [amountText, setAmountText] = useState("");
  const [amountTouched, setAmountTouched] = useState(false);
  const [payMode, setPayMode] = useState<PayMode>("now");
  const [method, setMethod] = useState<RefundMethod | null>(null);
  const [reference, setReference] = useState("");
  const [menu, setMenu] = useState<MenuChoice[] | null>(null);
  const [xLines, setXLines] = useState<XLine[]>([]);
  const [busy, setBusy] = useState(false);

  const isDelivery = order.delivery_type === "delivery";
  const isRefund = resolution === "refund";
  const isReplacement = resolution === "replacement";
  const isExchange = resolution === "exchange";

  useEffect(() => {
    let alive = true;
    fetchCasesForOrder(order.id)
      .then((c) => alive && setCases(c))
      .catch(() => alive && setCases([]));
    return () => {
      alive = false;
    };
  }, [order.id]);

  // The menu (with real prices) is only needed for an exchange.
  useEffect(() => {
    if (!isExchange || menu !== null) return;
    let alive = true;
    fetchMenuChoices().then((m) => alive && setMenu(m));
    return () => {
      alive = false;
    };
  }, [isExchange, menu]);

  const items = order.order_items ?? [];
  const remaining = useMemo(() => remainingQtyByItem(order, cases ?? []), [order, cases]);
  const left = useMemo(() => refundableLeft(order, cases ?? []), [order, cases]);

  const itemValue = items.reduce((s, i) => s + (qty[i.id] ?? 0) * i.unit_price, 0);
  const suggestedRaw = suggestedRefund(order, itemValue);
  const suggested = isExchange ? Math.round(suggestedRaw) : suggestedRaw;
  const amount = amountTouched ? Number(amountText) : suggested;
  const chosenCount = items.reduce((s, i) => s + (qty[i.id] ?? 0), 0);

  // Exchange: what the new item(s) cost (tax worked out exactly as for any order), and the difference.
  const xSubtotal = xLines.reduce((s, l) => s + l.price * l.qty, 0);
  const xTax = previewTax(xSubtotal, settings);
  const xTotal = xSubtotal + (xTax.inclusive ? 0 : xTax.tax);
  const credit = Math.round(Number.isFinite(amount) ? amount : 0);
  const diff = xTotal - credit;

  const setItemQty = (id: string, next: number) => {
    const max = remaining[id] ?? 0;
    setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(max, next)) }));
  };

  const addMenuItem = (key: string) => {
    const m = menu?.find((x) => x.key === key);
    if (!m) return;
    setXLines((ls) => {
      const found = ls.find((l) => l.key === key);
      return found ? ls.map((l) => (l.key === key ? { ...l, qty: Math.min(50, l.qty + 1) } : l)) : [...ls, { key, name: m.name, variant: m.variant, price: m.price, qty: 1 }];
    });
  };

  const methodInfo = REFUND_METHODS.find((m) => m.value === method);
  const noMoneyLeft = !isReplacement && left <= 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (chosenCount === 0) return toast.error("Choose the item(s) that came back.");
    if (!reason) return toast.error("Choose a reason.");

    if (isRefund || isExchange) {
      if (!Number.isFinite(amount) || amount <= 0) return toast.error(isExchange ? "Enter the credit for the returned item(s)." : "Enter the refund amount.");
      if (amount > left) return toast.error(`The most that can still be refunded or credited on this order is ${formatINR(left)}.`);
    }
    if (isRefund && payMode === "now") {
      if (!method) return toast.error("Choose how the refund is being paid.");
      if (methodInfo?.needsRef && !reference.trim()) return toast.error(`Enter the ${methodInfo.refLabel.toLowerCase()}.`);
    }
    if (isExchange && xLines.length === 0) return toast.error("Choose the new item(s) the customer is taking.");

    setBusy(true);
    try {
      const result = await createReturnCase({
        orderId: order.id,
        reason,
        notes: notes.trim(),
        items: items.filter((i) => (qty[i.id] ?? 0) > 0).map((i) => ({ order_item_id: i.id, qty: qty[i.id] })),
        amount: isExchange ? credit : amount,
        resolution,
        pickup: pickup && isDelivery,
        refundAtDoor: isRefund && pickup && isDelivery && payMode === "door",
        refundMethod: isRefund && payMode === "now" ? method : null,
        refundReference: isRefund && payMode === "now" ? reference.trim() : undefined,
        exchangeItems: isExchange ? xLines.map((l) => ({ name: l.name, variant: l.variant ?? undefined, qty: l.qty, unit_price: l.price })) : undefined,
      });
      if (result.resolution === "replacement") {
        toast.success(`Replacement ${result.replacement_order_number} sent to the kitchen (${result.case_number})`);
      } else if (result.resolution === "exchange") {
        const d = result.difference ?? 0;
        toast.success(
          `Exchange ${result.exchange_order_number} sent to the kitchen · ` +
            (d > 0 ? `customer pays ${formatINR(d)} more` : d < 0 ? `refund ${formatINR(-d)} to the customer` : "no difference to settle"),
        );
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

  const submitLabel = isReplacement
    ? "Send replacement to the kitchen"
    : isExchange
      ? diff > 0
        ? `Start exchange · customer pays ${formatINR(diff)} more`
        : diff < 0
          ? `Start exchange · refund ${formatINR(-diff)} to the customer`
          : "Start exchange"
      : payMode === "now"
        ? `Refund ${amount > 0 ? formatINR(amount) : ""} and issue credit note`
        : payMode === "door"
          ? "Save: delivery person refunds at the door"
          : "Save as pending refund";

  const grouped = useMemo(() => {
    const g = new Map<string, MenuChoice[]>();
    for (const m of menu ?? []) g.set(m.category, [...(g.get(m.category) ?? []), m]);
    return Array.from(g.entries());
  }, [menu]);

  return (
    <Shell title="Refund / replace / exchange" subtitle={`${order.order_number} · ${order.customer_name} · paid ${formatINR(order.total_inr)}`} onClose={onClose}>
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
            <div className="grid grid-cols-3 gap-2">
              <button type="button" onClick={() => setResolution("refund")} className={choiceCls(isRefund)}>
                Refund
              </button>
              <button type="button" onClick={() => setResolution("replacement")} className={choiceCls(isReplacement)}>
                Same item again
              </button>
              <button type="button" onClick={() => setResolution("exchange")} className={choiceCls(isExchange)}>
                Different item
              </button>
            </div>
            {noMoneyLeft && <p className="mt-2 text-xs text-muted-foreground">This order has no money left to refund or credit. You can still send the same item again.</p>}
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

          {isReplacement && (
            <div className="rounded-2xl border border-border bg-muted/40 p-4 text-xs leading-relaxed text-foreground">
              <p>
                The <b>same item(s)</b> are made again, free: a <b>REPLACEMENT</b> order goes to the kitchen (and the delivery team for delivery orders). It is
                not a sale and gets no invoice.
              </p>
              <p className="mt-2 text-muted-foreground">
                Cost of this replacement, at selling price: <b className="text-foreground">{formatINR(itemValue)}</b> — tracked on the Revenue page. If the item is
                sold out for today, raise its stock in Menu Control first. For a <i>different</i> item choose “Different item”.
              </p>
            </div>
          )}

          {(isRefund || isExchange) && (
            <div>
              <Label>{isExchange ? "Credit for the returned item(s) (₹)" : "Refund amount (₹)"}</Label>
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
                Worked out from the items{order.tax_inr && !order.tax_inclusive ? " plus tax" : ""}. You can change it. At most {formatINR(left)} can still be
                {isExchange ? " credited" : " refunded"} on this order.
              </p>
            </div>
          )}

          {isExchange && (
            <div>
              <Label>New item(s) the customer is taking</Label>
              {menu === null ? (
                <p className="text-xs text-muted-foreground">Loading the menu…</p>
              ) : (
                <select
                  value=""
                  onChange={(e) => addMenuItem(e.target.value)}
                  className={inputCls}
                  aria-label="Add a new item"
                >
                  <option value="">+ Add an item from the menu…</option>
                  {grouped.map(([cat, list]) => (
                    <optgroup key={cat} label={cat}>
                      {list.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.name}
                          {m.variant ? ` (${m.variant})` : ""} — {formatINR(m.price)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              )}
              {xLines.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {xLines.map((l) => (
                    <li key={l.key} className="flex items-center gap-3 rounded-2xl border border-border bg-background p-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {l.name}
                          {l.variant ? <span className="font-normal text-muted-foreground"> ({l.variant})</span> : null}
                        </p>
                        <p className="text-xs text-muted-foreground">{formatINR(l.price)} each</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setXLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))}
                          aria-label={`Fewer ${l.name}`}
                          className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-foreground"
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="w-6 text-center text-sm font-semibold tabular-nums text-foreground">{l.qty}</span>
                        <button
                          type="button"
                          onClick={() => setXLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, qty: Math.min(50, x.qty + 1) } : x)))}
                          aria-label={`More ${l.name}`}
                          className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-foreground"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setXLines((ls) => ls.filter((x) => x.key !== l.key))}
                          aria-label={`Remove ${l.name}`}
                          className="ml-1 flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:text-rose-600"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {xLines.length > 0 && (
                <dl className="mt-3 space-y-1.5 rounded-2xl border border-border bg-muted/40 p-4 text-sm">
                  <div className="flex justify-between text-muted-foreground">
                    <dt>New item(s){xTax.tax > 0 ? (xTax.inclusive ? " (tax included)" : " + tax") : ""}</dt>
                    <dd>{formatINR(xTotal)}</dd>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <dt>Credit for the returned item(s)</dt>
                    <dd>− {formatINR(credit)}</dd>
                  </div>
                  <div
                    className={`flex justify-between border-t border-border pt-2 text-base font-bold ${
                      diff > 0 ? "text-foreground" : diff < 0 ? "text-emerald-700" : "text-foreground"
                    }`}
                  >
                    <dt>{diff > 0 ? "Customer pays the difference" : diff < 0 ? "Shop refunds the difference" : "No difference"}</dt>
                    <dd>{formatINR(Math.abs(diff))}</dd>
                  </div>
                </dl>
              )}
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                The new item gets its own bill at its real price; the returned item gets a credit note. The price difference is always settled when the new
                item is handed over (collected from the customer, or refunded to them).
              </p>
            </div>
          )}

          {isRefund && (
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
              {payMode === "now" && <RefundPayFields method={method} onMethod={setMethod} reference={reference} onReference={setReference} />}
              {payMode === "door" && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  The delivery person pays {amount > 0 ? formatINR(amount) : "the refund"} to the customer when they collect the item, and records whether it
                  came from the cash they collected, their own cash, or their personal UPI. You settle up with them later in <b>Returns</b>.
                </p>
              )}
              {payMode === "later" && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  It's saved as “Refund pending”. When the money has been sent, open <b>Returns</b> and mark it paid with the reference number.
                </p>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || (noMoneyLeft && !isReplacement)}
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
            The original invoice stays as it is. A credit note is issued when a refund is paid or an exchange is completed.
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
