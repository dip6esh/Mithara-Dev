import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { FileText, Loader2, PackageCheck, RefreshCw, Truck, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { useReturnsRealtime } from "../../hooks/useAdminOrders";
import { RETURNS_CACHE_KEY, RETURN_BALANCES_CACHE_KEY, RETURN_HISTORY_CACHE_KEY, hasCache, useCachedState } from "../../lib/adminCache";
import { formatINR } from "../../lib/enquiry";
import {
  METHOD_LABEL,
  PAID_FROM_LABEL,
  REASON_LABEL,
  REFUND_TONE_CLASS,
  caseStatusLabel,
  cancelReturnCase,
  fetchDeliveryBalances,
  fetchReturnCases,
  friendlyReturnError,
  refundFactsOf,
  refundStatusOf,
  settleDeliveryRefunds,
  type DeliveryBalance,
  type ReturnCase,
  type ReturnStatus,
} from "../../lib/returns";
import { ModalBackdrop } from "../../components/ModalBackdrop";
import { ConfirmDialog } from "../../components/admin/ConfirmDialog";
import { PayRefundDialog } from "../../components/admin/ReturnCaseDialog";
import { ExchangeFinishDialog } from "../../components/admin/ExchangeFinishDialog";
import { ReceiveAtStoreDialog } from "../../components/admin/ReceiveAtStoreDialog";
import { ReturnProgress } from "../../components/admin/ReturnProgress";

export const Route = createFileRoute("/admin/returns")({
  // ?tab=... picks the list; the sidebar (Returns ▸ Pending / Closed / ...) links here.
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
    tab: (["action", "completed", "cancelled", "all", "settle"] as const).includes(search.tab as Tab)
      ? (search.tab as Tab)
      : undefined,
  }),
  head: () => ({ meta: [{ title: "Returns — Mithara Admin" }] }),
  component: ReturnsPage,
});

type Tab = "action" | "completed" | "cancelled" | "all" | "settle";

const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—";

const STATUS_STYLE: Record<ReturnStatus, string> = {
  pending_refund: "bg-muted text-muted-foreground",
  pending_replacement: "bg-muted text-muted-foreground",
  pending_exchange: "bg-muted text-muted-foreground",
  completed: "bg-emerald-500/15 text-emerald-700",
  cancelled: "bg-neutral-500/15 text-neutral-600",
};

const needsAction = (c: ReturnCase) => c.status === "pending_refund" || c.status === "pending_replacement" || c.status === "pending_exchange";

type SettleRow = { id: string; delivery_name: string | null; owed_to_delivery: number; cash_to_deduct: number; refunds_count: number; note: string | null; settled_by_name: string | null; settled_at: string };

function ReturnsPage() {
  const [cases, setCases] = useCachedState<ReturnCase[]>(RETURNS_CACHE_KEY, []);
  const [loading, setLoading] = useState(() => !hasCache(RETURNS_CACHE_KEY));
  const [notSetUp, setNotSetUp] = useState(false);
  const { tab: tabFromLink } = Route.useSearch();
  const tab: Tab = tabFromLink ?? "action";
  const navigate = useNavigate();
  const setTab = (t: Tab) => void navigate({ to: "/admin/returns", search: { tab: t } as never });
  const [paying, setPaying] = useState<ReturnCase | null>(null);
  const [finishing, setFinishing] = useState<ReturnCase | null>(null);
  const [receiving, setReceiving] = useState<ReturnCase | null>(null);
  const [cancelling, setCancelling] = useState<ReturnCase | null>(null);
  const [busy, setBusy] = useState(false);
  const [balances, setBalances] = useCachedState<DeliveryBalance[]>(RETURN_BALANCES_CACHE_KEY, []);
  const [history, setHistory] = useCachedState<SettleRow[]>(RETURN_HISTORY_CACHE_KEY, []);
  const [settling, setSettling] = useState<DeliveryBalance | null>(null);
  const [settleNote, setSettleNote] = useState("");

  const loadBalances = useCallback(async () => {
    setBalances(await fetchDeliveryBalances());
    const { data } = await supabase
      .from("refund_settlements")
      .select("id, delivery_name, owed_to_delivery, cash_to_deduct, refunds_count, note, settled_by_name, settled_at")
      .order("settled_at", { ascending: false })
      .limit(10);
    setHistory((data as SettleRow[]) ?? []);
  }, [setBalances, setHistory]);

  const load = useCallback(
    async (silent = true) => {
      if (!silent) setLoading(true);
      try {
        setCases(await fetchReturnCases());
        setNotSetUp(false);
        void loadBalances();
      } catch (err) {
        const msg = friendlyReturnError(err);
        if (/not set up yet/i.test(msg)) setNotSetUp(true);
        else if (!silent) toast.error("Could not load returns");
      } finally {
        setLoading(false);
      }
    },
    [setCases, loadBalances],
  );

  useEffect(() => {
    void load(hasCache(RETURNS_CACHE_KEY));
  }, [load]);

  // Another screen recording, paying or completing something shows up here without a refresh.
  useReturnsRealtime(() => void load(true));

  const counts = useMemo(() => {
    let action = 0;
    let completed = 0;
    let cancelled = 0;
    let refundsOwed = 0;
    for (const r of cases) {
      if (needsAction(r)) action += 1;
      if (r.status === "completed") completed += 1;
      if (r.status === "cancelled") cancelled += 1;
      if (r.status === "pending_refund") refundsOwed += Number(r.amount_inr);
    }
    return { action, completed, cancelled, all: cases.length, refundsOwed };
  }, [cases]);

  const settleTotal = balances.length;

  const shown = useMemo(() => {
    if (tab === "all") return cases;
    if (tab === "action") return cases.filter(needsAction);
    return cases.filter((c) => c.status === tab);
  }, [cases, tab]);

  const doCancel = async () => {
    if (!cancelling) return;
    setBusy(true);
    try {
      await cancelReturnCase(cancelling.id);
      toast.success("Cancelled");
      setCancelling(null);
      await load(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not cancel");
    } finally {
      setBusy(false);
    }
  };

  const doSettle = async () => {
    if (!settling) return;
    setBusy(true);
    try {
      await settleDeliveryRefunds(settling.user_id, settleNote);
      toast.success(`Settled with ${settling.name ?? "delivery person"}`);
      setSettling(null);
      setSettleNote("");
      await loadBalances();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not settle");
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ id: Tab; label: string; n: number }> = [
    { id: "action", label: "Pending", n: counts.action },
    { id: "completed", label: "Closed", n: counts.completed },
    { id: "cancelled", label: "Cancelled", n: counts.cancelled },
    { id: "all", label: "All", n: counts.all },
    { id: "settle", label: "Settle-up", n: settleTotal },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl font-semibold text-foreground">Returns, refunds &amp; replacements</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Start one from an order that has been handed over: open it in <b>Orders</b> and tap <b>Refund / replace / exchange</b>.
          </p>
        </div>
        <button
          onClick={() => void load(false)}
          className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-xs font-medium text-foreground shadow-sm hover:border-[#d39c54]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {notSetUp && (
        <div className="rounded-2xl border border-border bg-muted/50 p-4 text-sm text-foreground">
          <p className="font-semibold">One more setup step</p>
          <p className="mt-1 text-muted-foreground">
            The refunds database update has not been run yet. In Supabase open <b>SQL Editor</b>, paste the contents of{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">supabase/migrations/017_returns_and_refunds.sql</code> and press <b>Run</b>
            (then <code className="rounded bg-muted px-1 py-0.5 text-xs">018_returns_step2.sql</code>).
          </p>
        </div>
      )}

      {counts.action > 0 && tab !== "action" && tab !== "settle" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-muted/50 px-4 py-3">
          <p className="text-sm font-medium text-foreground">
            {counts.action} still need action
            {counts.refundsOwed > 0 ? (
              <>
                {" "}
                · refunds waiting to be paid: <span className="font-semibold">{formatINR(counts.refundsOwed)}</span>
              </>
            ) : null}
          </p>
          <button onClick={() => setTab("action")} className="text-xs font-semibold text-[#9a6420] hover:underline">
            Show them
          </button>
        </div>
      )}

      {/* Which list is showing. It is picked from the sidebar: Returns ▸ Pending / Closed / Cancelled ... */}
      {(() => {
        const cur = tabs.find((t) => t.id === tab) ?? tabs[0];
        return (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border pb-3">
            <h2 className="font-serif text-lg font-semibold text-foreground">{cur.label}</h2>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-foreground">{cur.n}</span>
          </div>
        );
      })()}

      {tab === "settle" ? (
        <section className="space-y-4">
          <div className="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
            When a delivery person refunds a customer at the door, it is tracked here. <b className="text-foreground">Shop owes them</b> is for refunds
            they paid from their own cash or personal UPI. <b className="text-foreground">Deduct from cash</b> is for refunds they paid out of cash they
            collected from customers. Mark someone settled whenever you have squared up with them, there are no deadlines.
          </div>
          {balances.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-border bg-card p-10 text-center">
              <Truck className="mx-auto h-8 w-8 text-muted-foreground/60" />
              <p className="mt-3 text-sm font-medium text-foreground">Nobody to settle with</p>
              <p className="mt-1 text-xs text-muted-foreground">Door refunds paid by delivery staff will appear here.</p>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {balances.map((b) => (
                <article key={b.user_id} className="rounded-3xl border border-border bg-card p-5 shadow-sm">
                  <h2 className="text-lg font-semibold text-foreground">{b.name ?? "Delivery person"}</h2>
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
                  <button
                    onClick={() => setSettling(b)}
                    className="mt-4 h-10 w-full rounded-xl bg-[#282345] text-sm font-semibold text-white transition hover:bg-[#1c1733]"
                  >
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
                    <span className="font-medium text-foreground">{h.delivery_name ?? "Delivery person"}</span>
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
      ) : loading && cases.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : shown.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-border bg-card p-10 text-center">
          <Undo2 className="mx-auto h-8 w-8 text-muted-foreground/60" />
          <p className="mt-3 text-sm font-medium text-foreground">{tab === "action" ? "Nothing needs action" : "Nothing here yet"}</p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {shown.map((c) => {
            const refund = c.order_refunds?.[0];
            const note = c.credit_notes?.[0];
            const isReplacement = c.resolution === "replacement";
            const isExchange = c.resolution === "exchange";
            const diff = Number(c.exchange_difference ?? 0);
            return (
              <article key={c.id} className="flex flex-col rounded-3xl border border-border bg-card p-5 shadow-sm">
                <header className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold tracking-wide text-muted-foreground">
                      {c.case_number} · {c.order_number}
                    </p>
                    <h2 className="mt-0.5 text-lg font-semibold text-foreground">{c.customer_name}</h2>
                  </div>
                  <div className="text-right">
                    <p className="font-serif text-xl font-bold text-foreground">{isReplacement ? "Replacement" : isExchange ? "Exchange" : formatINR(c.amount_inr)}</p>
                    <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[c.status]}`}>
                      {caseStatusLabel(c)}
                    </span>
                  </div>
                </header>

                <p className="mt-3 text-sm font-medium text-foreground">{REASON_LABEL[c.reason]}</p>
                <ul className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
                  {(c.order_return_items ?? []).map((i) => (
                    <li key={i.id}>
                      {i.qty}× {i.name}
                      {i.variant ? ` (${i.variant})` : ""}
                    </li>
                  ))}
                </ul>
                {c.notes && <p className="mt-2 rounded-xl bg-muted/60 px-3 py-2 text-xs text-foreground">“{c.notes}”</p>}
                <p className="mt-2 text-xs text-muted-foreground">
                  The original order {c.order_number} was handed over and paid. Its Orders entry now shows what went back.
                </p>
                <ReturnProgress c={c} tone="light" />

                {isReplacement && (
                  <p className="mt-3 flex items-center gap-1.5 text-xs text-foreground">
                    <PackageCheck className="h-3.5 w-3.5 text-muted-foreground" />
                    New order <span className="font-mono font-semibold">{c.replacement?.order_number ?? "—"}</span>
                    {c.status === "pending_replacement" ? " · with the kitchen / waiting to be handed over" : ""}
                  </p>
                )}
                {isReplacement && Number(c.cost_inr ?? 0) > 0 && (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Cost of this free replacement (at selling price): <span className="font-semibold text-foreground">{formatINR(Number(c.cost_inr))}</span>
                  </p>
                )}
                {isExchange && (
                  <div className="mt-3 space-y-1 text-xs text-foreground">
                    <p className="flex items-center gap-1.5">
                      <PackageCheck className="h-3.5 w-3.5 text-muted-foreground" />
                      New order <span className="font-mono font-semibold">{c.exchange?.order_number ?? "—"}</span>
                      {c.status === "pending_exchange" ? " · with the kitchen / waiting to be handed over" : ""}
                    </p>
                    <p className="text-muted-foreground">
                      Credit for the returned item: <span className="font-semibold text-foreground">{formatINR(c.amount_inr)}</span> · New item:{" "}
                      <span className="font-semibold text-foreground">{formatINR(Number(c.amount_inr) + diff)}</span>
                    </p>
                    <p className={diff > 0 ? "font-semibold text-foreground" : diff < 0 ? "font-semibold text-emerald-700" : "text-muted-foreground"}>
                      {diff > 0
                        ? `Customer pays ${formatINR(diff)} more`
                        : diff < 0
                          ? `Shop refunds ${formatINR(-diff)}`
                          : "Same value: nothing to settle"}
                      {c.status === "completed" && diff !== 0 && c.exchange_method
                        ? ` · ${METHOD_LABEL[c.exchange_method]}${c.exchange_reference ? ` (${c.exchange_reference})` : ""} · ${c.exchange_settled_by_name ?? "—"}`
                        : ""}
                    </p>
                  </div>
                )}
                {c.pickup_required && c.status !== "cancelled" && (
                  <div className="mt-1.5 space-y-0.5 text-xs text-foreground">
                    <p className="flex items-center gap-1.5">
                      <Truck className="h-3.5 w-3.5 text-[#b9772a]" />
                      Old item pickup:{" "}
                      {c.pickup_status === "picked_up"
                        ? `collected by ${c.pickup_by_name ?? "delivery"} · ${fmtDateTime(c.pickup_at)}`
                        : "waiting for the delivery team"}
                    </p>
                    {c.pickup_status === "picked_up" && (
                      <p className="pl-5 text-muted-foreground">
                        {c.received_at_store_at
                          ? `At the store · brought back by ${c.brought_back_by_name ?? c.pickup_by_name ?? "—"} · received by ${c.received_by_name ?? "—"} · ${fmtDateTime(c.received_at_store_at)}`
                          : "Not yet received at the store"}
                      </p>
                    )}
                    {(() => {
                      const rs = refundStatusOf(refundFactsOf(c));
                      return (
                        <p className="pl-5">
                          Refund: <span className={`font-semibold ${REFUND_TONE_CLASS[rs.tone]}`}>{rs.label}</span>
                        </p>
                      );
                    })()}
                  </div>
                )}
                {c.refund_at_door && c.status === "pending_refund" && (
                  <p className="mt-1.5 text-xs text-muted-foreground">Refund to be paid at the door by the delivery person. You can still pay it yourself below.</p>
                )}

                <p className="mt-3 text-xs text-muted-foreground">
                  Recorded by {c.created_by_name ?? "—"} · {fmtDateTime(c.created_at)}
                </p>
                {c.status === "completed" && refund && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Paid by {METHOD_LABEL[refund.method]}
                    {refund.reference ? ` (${refund.reference})` : ""} · {refund.paid_by_name ?? "—"} · {fmtDateTime(refund.paid_at)}
                    {refund.paid_from && refund.paid_from !== "business" ? ` · ${PAID_FROM_LABEL[refund.paid_from]}` : ""}
                  </p>
                )}
                {c.status === "completed" && isReplacement && (
                  <p className="mt-1 text-xs text-muted-foreground">Replacement handed over {fmtDateTime(c.completed_at)}</p>
                )}
                {c.status === "cancelled" && <p className="mt-1 text-xs text-muted-foreground">Cancelled {fmtDateTime(c.cancelled_at)}</p>}

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {c.pickup_required && c.status !== "cancelled" && c.pickup_status === "picked_up" && !c.received_at_store_at && (
                    <button
                      onClick={() => setReceiving(c)}
                      className="h-10 rounded-xl border border-[#282345] px-4 text-sm font-semibold text-[#282345] transition hover:bg-[#282345]/5"
                    >
                      Item received at store
                    </button>
                  )}
                  {c.status === "pending_exchange" && c.exchange?.delivery_type === "delivery" ? (
                    <span className="rounded-xl border border-dashed border-border px-4 py-2.5 text-xs text-muted-foreground">
                      Home delivery: the delivery person finishes this exchange at the customer&apos;s door
                    </span>
                  ) : (
                    c.status === "pending_exchange" &&
                    (c.exchange?.kitchen_status === "ready" ? (
                      <button
                        onClick={() => setFinishing(c)}
                        className="h-10 rounded-xl bg-[#282345] px-4 text-sm font-semibold text-white transition hover:bg-[#1c1733]"
                      >
                        Finish exchange
                      </button>
                    ) : (
                      <span className="rounded-xl border border-dashed border-border px-4 py-2.5 text-xs text-muted-foreground">
                        Waiting for the kitchen to mark the new order ready
                      </span>
                    ))
                  )}
                  {c.status === "pending_refund" && (
                    <button
                      onClick={() => setPaying(c)}
                      className="h-10 rounded-xl bg-[#282345] px-4 text-sm font-semibold text-white transition hover:bg-[#1c1733]"
                    >
                      Mark refund paid
                    </button>
                  )}
                  {needsAction(c) && (
                    <button
                      onClick={() => setCancelling(c)}
                      className="h-10 rounded-xl border border-border px-4 text-sm font-semibold text-muted-foreground transition hover:border-rose-400 hover:text-rose-600"
                    >
                      Cancel
                    </button>
                  )}
                  {note && (
                    <Link
                      to="/credit-note/$creditNoteId"
                      params={{ creditNoteId: note.id }}
                      className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold text-foreground transition hover:border-[#d39c54]"
                    >
                      <FileText className="h-4 w-4 text-[#b9772a]" />
                      Credit note {note.credit_note_number}
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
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
            void load(true);
          }}
        />
      )}

      {finishing && (
        <ExchangeFinishDialog
          caseId={finishing.id}
          caseNumber={finishing.case_number}
          orderNumber={finishing.exchange?.order_number ?? finishing.order_number}
          difference={Number(finishing.exchange_difference ?? 0)}
          mode="staff"
          onClose={() => setFinishing(null)}
          onDone={() => {
            setFinishing(null);
            void load(true);
          }}
        />
      )}

      {paying && (
        <PayRefundDialog
          caseRow={paying}
          onClose={() => setPaying(null)}
          onDone={() => {
            setPaying(null);
            void load(true);
          }}
        />
      )}

      {cancelling && (
        <ConfirmDialog
          title={`Cancel ${cancelling.case_number}?`}
          intro={
            cancelling.resolution === "replacement" || cancelling.resolution === "exchange"
              ? `The ${cancelling.resolution === "exchange" ? "exchange" : "replacement"} order for ${cancelling.customer_name} will be cancelled.`
              : `The ${formatINR(cancelling.amount_inr)} refund for ${cancelling.customer_name} will not be paid.`
          }
          effects={
            cancelling.resolution === "replacement" || cancelling.resolution === "exchange"
              ? ["The new order is cancelled (only a manager can do this once it is with the kitchen).", "No credit note is issued. You can record a new refund, replacement or exchange on the order if needed."]
              : ["No money is recorded as paid and no credit note is issued.", "You can record a new refund on the order if needed."]
          }
          confirmLabel="Cancel this"
          cancelLabel="Keep it"
          tone="danger"
          busy={busy}
          onConfirm={() => void doCancel()}
          onClose={() => setCancelling(null)}
        />
      )}

      {settling && (
        <ModalBackdrop onClose={() => setSettling(null)}>
          <div className="admin-theme relative w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl">
            <h2 className="font-serif text-2xl font-semibold text-foreground">Settle up with {settling.name ?? "this delivery person"}?</h2>
            <p className="mt-1 text-sm text-muted-foreground">This marks all their open door refunds as squared up.</p>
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
              <button
                onClick={() => setSettling(null)}
                disabled={busy}
                className="h-11 rounded-xl border border-border text-sm font-semibold text-muted-foreground hover:bg-muted disabled:opacity-60"
              >
                Not yet
              </button>
              <button
                onClick={() => void doSettle()}
                disabled={busy}
                className="flex h-11 items-center justify-center rounded-xl bg-[#282345] text-sm font-semibold text-white hover:bg-[#1c1733] disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Mark as settled"}
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}
