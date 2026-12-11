import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Wallet } from "lucide-react";
import { EmptyState, MODAL_BODY, MODAL_CARD, MODAL_FOOTER, ModalHeader, btn } from "./ui";
import { ModalBackdrop } from "../ModalBackdrop";
import { formatINR } from "../../lib/enquiry";
import {
  COLLECTED_INTO_LABEL,
  fetchOpenCollections,
  settleRiderAccount,
  type CashSettlementRow,
  type OpenCollection,
  type RiderAccount,
} from "../../lib/cashSettlement";

const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—";

const round2 = (v: number) => Math.round(v * 100) / 100;

function Row({ label, value, tone = "plain", hint }: { label: string; value: string; tone?: "plain" | "good" | "strong"; hint?: string }) {
  const bg = tone === "good" ? "bg-emerald-500/10" : tone === "strong" ? "bg-secondary" : "bg-muted/60";
  return (
    <div className={`flex items-center justify-between gap-3 rounded-xl px-3 py-2 ${bg}`}>
      <dt className="text-sm text-foreground">
        {label}
        {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
      </dt>
      <dd className="shrink-0 text-lg font-bold tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

/** Everything a rider owes the shop (or the shop owes them), per rider, with one "Settle up" step. */
export function CashSettleSection({
  accounts,
  history,
  onChanged,
}: {
  accounts: RiderAccount[];
  history: CashSettlementRow[];
  onChanged: () => void | Promise<void>;
}) {
  const [settling, setSettling] = useState<RiderAccount | null>(null);

  return (
    <section className="space-y-4">
      <p className="text-xs text-muted-foreground">
        <b className="text-foreground">Cash on delivery</b> is counted when a rider marks an order delivered. Cash and UPI paid to the rider’s
        own number are owed to the shop. UPI paid to the shop’s QR is already in the shop’s account. Refunds the rider paid on delivery are taken off.
      </p>

      {accounts.length === 0 ? (
        <EmptyState>Nobody to settle with</EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {accounts.map((a) => (
            <article key={a.user_id} className="rounded-3xl border border-border bg-card p-5 shadow-sm">
              <h2 className="text-lg font-semibold text-foreground">{a.name ?? "Rider"}</h2>
              <p className="text-xs text-muted-foreground">
                {a.orders} order{a.orders === 1 ? "" : "s"}
                {a.refunds > 0 ? ` · ${a.refunds} door refund${a.refunds === 1 ? "" : "s"}` : ""}
                {a.since ? ` · since ${fmtDateTime(a.since)}` : ""}
              </p>
              <dl className="mt-4 space-y-2">
                <Row label="Cash collected" value={formatINR(a.cash)} />
                <Row label="UPI to the rider’s own number" value={formatINR(a.personal_upi)} />
                {a.refund_cash_deduct > 0 && <Row label="Refunds paid from that cash" value={`− ${formatINR(a.refund_cash_deduct)}`} />}
                {a.refund_owed > 0 && <Row label="Refunds paid from the rider’s own money" value={`− ${formatINR(a.refund_owed)}`} />}
                <Row
                  label={a.net_to_hand_in < 0 ? "Shop pays the rider" : "Rider hands over"}
                  value={formatINR(Math.abs(a.net_to_hand_in))}
                  tone={a.net_to_hand_in < 0 ? "good" : "strong"}
                />
              </dl>
              {a.shop_upi > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">{formatINR(a.shop_upi)} more went straight to the shop’s UPI (nothing owed).</p>
              )}
              <button onClick={() => setSettling(a)} className={`${btn.primary} mt-4 w-full`}>
                Settle up
              </button>
            </article>
          ))}
        </div>
      )}

      {history.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">Recently settled</h3>
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {history.map((h) => {
              const d = h.difference_amount;
              return (
                <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <span className="font-medium text-foreground">{h.delivery_name ?? "Rider"}</span>
                  <span className="text-xs text-muted-foreground">
                    {h.orders_count} order{h.orders_count === 1 ? "" : "s"} · expected {formatINR(h.expected_amount)} · received {formatINR(h.received_amount)}
                    {d !== 0 && (
                      <b className={d < 0 ? " text-rose-700" : " text-amber-700"}>
                        {" "}
                        · {d < 0 ? "short" : "extra"} {formatINR(Math.abs(d))}
                      </b>
                    )}{" "}
                    · {fmtDateTime(h.settled_at)} · {h.settled_by_name ?? "—"}
                    {h.note ? ` · “${h.note}”` : ""}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {settling && (
        <SettleDialog
          account={settling}
          onClose={() => setSettling(null)}
          onDone={async () => {
            setSettling(null);
            await onChanged();
          }}
        />
      )}
    </section>
  );
}

/** The one settle-up step. Used by the Payments page and by the order window, so both follow exactly the same rules. */
export function SettleDialog({
  account,
  onClose,
  onDone,
  highlightOrderId,
}: {
  account: RiderAccount;
  onClose: () => void;
  onDone: () => void | Promise<void>;
  /** The order the person came from, marked in the list so it is clear this settles the rider's WHOLE account. */
  highlightOrderId?: string;
}) {
  const expected = round2(account.net_to_hand_in);
  const payingRider = expected < 0;
  const [amount, setAmount] = useState(String(Math.abs(expected)));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [orders, setOrders] = useState<OpenCollection[] | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchOpenCollections(account.user_id).then((r) => alive && setOrders(r));
    return () => {
      alive = false;
    };
  }, [account.user_id]);

  const typed = amount.trim() === "" ? null : Number(amount);
  const valid = typed !== null && Number.isFinite(typed) && typed >= 0;
  // Signed: positive = the rider handed money to the shop, negative = the shop paid the rider.
  const received = valid ? round2(payingRider ? -typed : typed) : null;
  const diff = received === null ? 0 : round2(received - expected);
  const needsNote = diff !== 0;
  const canSave = valid && (!needsNote || note.trim().length > 0) && !busy;

  const money = useMemo(() => (orders ?? []).filter((o) => o.collected_into !== "shop_upi"), [orders]);

  const submit = async () => {
    if (received === null) return;
    setBusy(true);
    try {
      await settleRiderAccount(account.user_id, received, note);
      toast.success(diff === 0 ? `Settled with ${account.name ?? "rider"}` : `Settled with ${account.name ?? "rider"} · ${diff < 0 ? "short" : "extra"} ${formatINR(Math.abs(diff))} recorded`);
      await onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not settle");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalBackdrop onClose={onClose}>
      <div className={`${MODAL_CARD} max-w-lg`}>
        <ModalHeader
          icon={Wallet}
          title={`Settle up with ${account.name ?? "this rider"}?`}
          subtitle="Count the money first. This records that it is done, and closes all the orders below."
          onClose={onClose}
        />

        <div className={MODAL_BODY}>
          {money.length > 0 && (
            <div className="max-h-44 divide-y divide-border overflow-y-auto rounded-xl border border-border">
              {money.map((o) => (
                <div key={o.order_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="text-foreground">
                    #{o.order_number} <span className="text-xs text-muted-foreground">· {COLLECTED_INTO_LABEL[o.collected_into]}</span>
                    {highlightOrderId === o.order_id && (
                      <span className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold text-foreground">this order</span>
                    )}
                  </span>
                  <span className="font-medium tabular-nums text-foreground">{formatINR(o.amount_inr)}</span>
                </div>
              ))}
            </div>
          )}
          {orders === null && <p className="text-xs text-muted-foreground">Loading orders…</p>}

          <dl className="mt-4 space-y-2">
            <Row label={payingRider ? "The shop should pay the rider" : "The rider should hand in"} value={formatINR(Math.abs(expected))} tone="strong" />
          </dl>

          <label className="mt-4 block text-[13px] font-semibold text-foreground">
            {payingRider ? "Amount you paid the rider" : "Amount actually received from the rider"}
          </label>
          <div className="mt-1.5 flex items-center gap-2">
            <span className="text-lg font-semibold text-foreground">₹</span>
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
              inputMode="decimal"
              className="h-11 w-full rounded-xl border border-border bg-card px-3.5 text-sm text-foreground focus:border-[#282345] focus:outline-none focus:ring-4 focus:ring-[#282345]/10"
            />
          </div>

          {valid && diff !== 0 && (
            <p className={`mt-2 rounded-xl px-3 py-2 text-xs font-medium ${diff < 0 ? "bg-rose-500/10 text-rose-700" : "bg-amber-500/10 text-amber-700"}`}>
              {diff < 0 ? "Short" : "Extra"} by {formatINR(Math.abs(diff))}. This difference is saved with the settlement. Add a note to explain it.
            </p>
          )}

          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={needsNote ? "Note (required), e.g. ₹50 change given to customer" : "Note (optional)"}
            maxLength={200}
            className="mt-3 h-11 w-full rounded-xl border border-border bg-card px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-[#282345] focus:outline-none focus:ring-4 focus:ring-[#282345]/10"
          />
        </div>

        <div className={MODAL_FOOTER}>
          <button onClick={onClose} disabled={busy} className={btn.secondary}>
            Not yet
          </button>
          <button onClick={() => void submit()} disabled={!canSave} className={btn.primary}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Mark as settled"}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
