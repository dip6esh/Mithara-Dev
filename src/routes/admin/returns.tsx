import { EmptyState, LOADING_TEXT, PageHeader, RefreshButton, StatusChip, btn } from "../../components/admin/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { FileText, Loader2, PackageCheck, Truck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { useReturnsRealtime } from "../../hooks/useAdminOrders";
import { RETURNS_CACHE_KEY, hasCache, useCachedState } from "../../lib/adminCache";
import { formatINR } from "../../lib/enquiry";
import {
  METHOD_LABEL,
  PAID_FROM_LABEL,
  REASON_LABEL,
  REFUND_TONE_CLASS,
  awaitingStoreReceipt,
  caseStatusLabel,
  cancelReturnCase,
  fetchReturnCases,
  friendlyReturnError,
  refundFactsOf,
  refundStatusOf,
  type ReturnCase,
  type ReturnStatus,
} from "../../lib/returns";
import { ModalBackdrop } from "../../components/ModalBackdrop";
import { ConfirmDialog } from "../../components/admin/ConfirmDialog";
import { PayRefundDialog } from "../../components/admin/ReturnCaseDialog";
import { ExchangeFinishDialog } from "../../components/admin/ExchangeFinishDialog";
import { ReceiveAtStoreDialog } from "../../components/admin/ReceiveAtStoreDialog";
import { ReturnProgress } from "../../components/admin/ReturnProgress";
import { TabPills } from "../../components/admin/TabPills";

export const Route = createFileRoute("/admin/returns")({
  // ?tab=... picks the list; the pills at the top of this page (Pending / Completed / ...) link here.
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
    tab: (["action", "receive", "completed", "cancelled", "all"] as const).includes(search.tab as Tab)
      ? (search.tab as Tab)
      : undefined,
  }),
  head: () => ({ meta: [{ title: "Returns — Mithara Admin" }] }),
  component: ReturnsPage,
});

type Tab = "action" | "receive" | "completed" | "cancelled" | "all";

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

  const load = useCallback(
    async (silent = true) => {
      if (!silent) setLoading(true);
      try {
        setCases(await fetchReturnCases());
        setNotSetUp(false);
      } catch (err) {
        const msg = friendlyReturnError(err);
        if (/not set up yet/i.test(msg)) setNotSetUp(true);
        else if (!silent) toast.error("Could not load returns");
      } finally {
        setLoading(false);
      }
    },
    [setCases],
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
    let receive = 0;
    let refundsOwed = 0;
    for (const r of cases) {
      if (needsAction(r)) action += 1;
      if (awaitingStoreReceipt(r)) receive += 1;
      if (r.status === "completed") completed += 1;
      if (r.status === "cancelled") cancelled += 1;
      if (r.status === "pending_refund") refundsOwed += Number(r.amount_inr);
    }
    return { action, receive, completed, cancelled, all: cases.length, refundsOwed };
  }, [cases]);

  const shown = useMemo(() => {
    if (tab === "all") return cases;
    if (tab === "action") return cases.filter(needsAction);
    if (tab === "receive") return cases.filter(awaitingStoreReceipt);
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

  const tabs: Array<{ id: Tab; label: string; n: number }> = [
    { id: "action", label: "Pending", n: counts.action },
    { id: "receive", label: "To receive", n: counts.receive },
    { id: "completed", label: "Completed", n: counts.completed },
    { id: "cancelled", label: "Cancelled", n: counts.cancelled },
    { id: "all", label: "All", n: counts.all },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Returns">
        <RefreshButton onClick={() => void load(false)} loading={loading} />
      </PageHeader>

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

      {counts.action > 0 && tab !== "action" && (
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

      {/* Which list is showing: the same pills as Orders and Deliveries, with live counts. */}
      <TabPills
        to="/admin/returns"
        label="Return lists"
        active={tab}
        tabs={tabs.map((t) => ({ value: t.id, label: t.label, count: t.n, alertTone: t.id === "receive" }))}
      />

      {loading && cases.length === 0 ? (
        <EmptyState>{LOADING_TEXT}</EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState>
          {tab === "action"
            ? "Nothing needs action. To start a return, open an order in Orders."
            : tab === "receive"
              ? "No collected items are waiting at the door. When a rider collects an item, it shows here until the store confirms it arrived."
              : "Nothing here yet"}
        </EmptyState>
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
                  The original order {c.order_number} was completed and paid. Its Orders entry now shows what went back.
                </p>
                <ReturnProgress c={c} tone="light" />

                {isReplacement && (
                  <p className="mt-3 flex items-center gap-1.5 text-xs text-foreground">
                    <PackageCheck className="h-3.5 w-3.5 text-muted-foreground" />
                    New order <span className="font-mono font-semibold">{c.replacement?.order_number ?? "—"}</span>
                    {c.status === "pending_replacement" ? " · with the kitchen / waiting to be delivered" : ""}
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
                      {c.status === "pending_exchange" ? " · with the kitchen / waiting to be delivered" : ""}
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
                  <p className="mt-1.5 text-xs text-muted-foreground">The rider pays this refund on delivery. You can also pay it below.</p>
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
                  <p className="mt-1 text-xs text-muted-foreground">Replacement delivered {fmtDateTime(c.completed_at)}</p>
                )}
                {c.status === "cancelled" && <p className="mt-1 text-xs text-muted-foreground">Cancelled {fmtDateTime(c.cancelled_at)}</p>}

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {awaitingStoreReceipt(c) && (
                    <button onClick={() => setReceiving(c)} className={`${btn.primary} inline-flex items-center gap-1.5`}>
                      <PackageCheck className="h-4 w-4" aria-hidden="true" /> Item received at store
                    </button>
                  )}
                  {c.status === "pending_exchange" && c.exchange?.delivery_type === "delivery" ? (
                    <span className="text-xs text-muted-foreground">
                      Home delivery: the rider finishes this exchange on delivery
                    </span>
                  ) : (
                    c.status === "pending_exchange" &&
                    (c.exchange?.kitchen_status === "ready" ? (
                      <button
                        onClick={() => setFinishing(c)}
                        className={btn.primary}
                      >
                        Finish exchange
                      </button>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        Waiting for the kitchen
                      </span>
                    ))
                  )}
                  {c.status === "pending_refund" && (
                    <button
                      onClick={() => setPaying(c)}
                      className={btn.primary}
                    >
                      Mark refund paid
                    </button>
                  )}
                  {needsAction(c) && (
                    <button
                      onClick={() => setCancelling(c)}
                      className={btn.danger}
                    >
                      Cancel
                    </button>
                  )}
                  {note && (
                    <Link
                      to="/credit-note/$creditNoteId"
                      params={{ creditNoteId: note.id }}
                      className={btn.secondary}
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

    </div>
  );
}
