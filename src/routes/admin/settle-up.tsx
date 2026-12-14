import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { useReturnsRealtime } from "../../hooks/useAdminOrders";
import { CASH_ACCOUNTS_CACHE_KEY, CASH_HISTORY_CACHE_KEY, RETURN_BALANCES_CACHE_KEY, RETURN_HISTORY_CACHE_KEY, hasCache, useCachedState } from "../../lib/adminCache";
import { fetchCashSettlements, fetchRiderAccounts, ridersHoldingMoney, type CashSettlementRow, type RiderAccount } from "../../lib/cashSettlement";
import { PaymentsTabs } from "../../components/admin/PaymentsTabs";
import { CashSettleSection } from "../../components/admin/CashSettleSection";
import { EmptyState, PageHeader, RefreshButton, btn } from "../../components/admin/ui";
import { ModalBackdrop } from "../../components/ModalBackdrop";
import { formatINR } from "../../lib/enquiry";
import { fetchDeliveryBalances, settleDeliveryRefunds, type DeliveryBalance } from "../../lib/returns";

/**
 * Payments ▸ Rider cash (the Settle-up page): the cash riders collected on delivery and the refunds they paid out of pocket, counted against
 * what the shop owes them. It used to be a tab inside Returns; it sits with Deliveries now because it is about riders.
 * Open to the Owner, Manager and Counter (not to delivery staff).
 */
export const Route = createFileRoute("/admin/settle-up")({
  head: () => ({ meta: [{ title: "Settle-up — Mithara Admin" }] }),
  component: SettleUpPage,
});

type SettleRow = { id: string; delivery_name: string | null; owed_to_delivery: number; cash_to_deduct: number; refunds_count: number; note: string | null; settled_by_name: string | null; settled_at: string };

const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—";

function SettleUpPage() {
  const [balances, setBalances] = useCachedState<DeliveryBalance[]>(RETURN_BALANCES_CACHE_KEY, []);
  const [history, setHistory] = useCachedState<SettleRow[]>(RETURN_HISTORY_CACHE_KEY, []);
  // Cash on delivery + door refunds, per rider (database update 035). null = not installed: the refund-only view below is used.
  const [accounts, setAccounts] = useCachedState<RiderAccount[] | null>(CASH_ACCOUNTS_CACHE_KEY, null);
  const [cashHistory, setCashHistory] = useCachedState<CashSettlementRow[]>(CASH_HISTORY_CACHE_KEY, []);
  const [settling, setSettling] = useState<DeliveryBalance | null>(null);
  const [settleNote, setSettleNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  // False until the first answer has come back. Before that, an empty `accounts` only means "not loaded yet", not
  // "not installed", so no setup notice may be shown (it used to flash on screen for a moment).
  const [accountsChecked, setAccountsChecked] = useState(() => hasCache(CASH_ACCOUNTS_CACHE_KEY));

  const loadBalances = useCallback(async () => {
    try {
      const [acc, cashHist] = await Promise.all([fetchRiderAccounts(), fetchCashSettlements(10)]);
      setAccounts(acc);
      setAccountsChecked(true);
      setCashHistory(cashHist);
      setBalances(await fetchDeliveryBalances());
      const { data } = await supabase
        .from("refund_settlements")
        .select("id, delivery_name, owed_to_delivery, cash_to_deduct, refunds_count, note, settled_by_name, settled_at")
        .order("settled_at", { ascending: false })
        .limit(10);
      setHistory((data as SettleRow[]) ?? []);
    } catch {
      toast.error("Could not load settle-up");
    }
  }, [setBalances, setHistory, setAccounts, setCashHistory]);

  useEffect(() => {
    void loadBalances();
  }, [loadBalances]);

  // A refund or a delivery being recorded on another screen shows up here without a refresh.
  useReturnsRealtime(() => void loadBalances());

  const refresh = async () => {
    setLoading(true);
    try {
      await loadBalances();
    } finally {
      setLoading(false);
    }
  };

  const doSettle = async () => {
    if (!settling) return;
    setBusy(true);
    try {
      await settleDeliveryRefunds(settling.user_id, settleNote);
      toast.success(`Settled with ${settling.name ?? "rider"}`);
      setSettling(null);
      setSettleNote("");
      await loadBalances();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not settle");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Payments" subtitle="Cash riders collected on delivery and refunds they paid, counted against what the shop owes them.">
        <RefreshButton onClick={() => void refresh()} loading={loading} />
      </PageHeader>

      <PaymentsTabs active="rider-cash" riders={accounts ? ridersHoldingMoney(accounts).length : undefined} />

      {!accounts && !accountsChecked ? (
        <EmptyState>Loading…</EmptyState>
      ) : accounts ? (
        <CashSettleSection accounts={accounts} history={cashHistory} onChanged={loadBalances} />
      ) : (
        <section className="space-y-4">
          <div className="rounded-2xl border border-border bg-muted/50 p-4 text-sm text-foreground">
            <p className="font-semibold">Cash on delivery settle-up is not switched on yet</p>
            <p className="mt-1 text-muted-foreground">
              In Supabase open <b>SQL Editor</b>, paste <code className="rounded bg-muted px-1 py-0.5 text-xs">supabase/migrations/035_cod_cash_settlement.sql</code> and press <b>Run</b>, then refresh this page. Until then only refunds paid on delivery are listed here.
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            <b className="text-foreground">Shop owes</b> = paid from the rider’s own money.{" "}
            <b className="text-foreground">Deduct from cash</b> = paid from cash they collected.
          </p>
          {balances.length === 0 ? (
            <EmptyState>Nobody to settle with</EmptyState>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {balances.map((b) => (
                <article key={b.user_id} className="rounded-3xl border border-border bg-card p-5 shadow-sm">
                  <h2 className="text-lg font-semibold text-foreground">{b.name ?? "Rider"}</h2>
                  <p className="text-xs text-muted-foreground">
                    {b.count} refund{b.count > 1 ? "s" : ""} · since {fmtDateTime(b.since)}
                  </p>
                  <dl className="mt-4 space-y-2 text-sm">
                    <div className="flex items-center justify-between rounded-xl bg-emerald-500/10 px-3 py-2">
                      <dt className="text-foreground">Shop owes them</dt>
                      <dd className="font-serif text-lg font-bold text-emerald-700">{formatINR(b.owed)}</dd>
                    </div>
                    <div className="flex items-center justify-between rounded-xl bg-muted/60 px-3 py-2">
                      <dt className="text-foreground">Deduct from cash they hand in</dt>
                      <dd className="font-serif text-lg font-bold text-foreground">{formatINR(b.cash_to_deduct)}</dd>
                    </div>
                  </dl>
                  <button onClick={() => setSettling(b)} className={`${btn.primary} mt-4 w-full`}>
                    Mark as settled
                  </button>
                </article>
              ))}
            </div>
          )}
          {history.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">Recently settled</h3>
              <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                {history.map((h) => (
                  <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                    <span className="font-medium text-foreground">{h.delivery_name ?? "Rider"}</span>
                    <span className="text-xs text-muted-foreground">
                      owed {formatINR(h.owed_to_delivery)} · deducted {formatINR(h.cash_to_deduct)} · {h.refunds_count} refund{h.refunds_count > 1 ? "s" : ""} ·{" "}
                      {fmtDateTime(h.settled_at)} · {h.settled_by_name ?? "—"}
                      {h.note ? ` · “${h.note}”` : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {settling && !accounts && (
        <ModalBackdrop onClose={() => setSettling(null)}>
          <div className="admin-theme relative w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl">
            <h2 className="font-serif text-2xl font-semibold text-foreground">Settle up with {settling.name ?? "this rider"}?</h2>
            <p className="mt-1 text-sm text-muted-foreground">This marks all their open refunds paid on delivery as squared up.</p>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex items-center justify-between rounded-xl bg-emerald-500/10 px-3 py-2">
                <dt className="text-foreground">Shop pays them</dt>
                <dd className="font-serif text-lg font-bold text-emerald-700">{formatINR(settling.owed)}</dd>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-muted/60 px-3 py-2">
                <dt className="text-foreground">Deduct from the cash they hand in</dt>
                <dd className="font-serif text-lg font-bold text-foreground">{formatINR(settling.cash_to_deduct)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">Do the actual payment and cash count yourselves first; this only records that it is done.</p>
            <input
              value={settleNote}
              onChange={(e) => setSettleNote(e.target.value)}
              placeholder="Note (optional), e.g. paid by UPI on 3 Dec"
              maxLength={200}
              className="mt-4 h-11 w-full rounded-xl border border-border bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-[#d39c54] focus:outline-none focus:ring-4 focus:ring-[#d39c54]/20"
            />
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button onClick={() => setSettling(null)} disabled={busy} className={btn.ghostLg}>
                Not yet
              </button>
              <button onClick={() => void doSettle()} disabled={busy} className={btn.primaryLg}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Mark as settled"}
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}
