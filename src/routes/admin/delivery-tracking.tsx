import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Clock, Loader2, PackageCheck, RefreshCw, Timer, Truck } from "lucide-react";
import { toast } from "sonner";
import { useOrdersRealtime } from "../../hooks/useAdminOrders";
import {
  DELIVERY_WAITING_CACHE_KEY,
  RETURNS_CACHE_KEY,
  cacheGet,
  cacheSet,
  deliveryRecordsKey,
  hasCache,
} from "../../lib/adminCache";
import { formatINR } from "../../lib/enquiry";
import {
  RANGE_LABEL,
  deliveredAtOf,
  fetchDeliveryRecords,
  fetchWaitingForDelivery,
  fmtDayTime,
  fmtTime,
  formatDuration,
  rangeStart,
  statsByPerson,
  statsFor,
  tripMs,
  waitBeforeLeavingMs,
  type RangeKey,
} from "../../lib/deliveryStats";
import { REFUND_TONE_CLASS, fetchReturnCases, refundFactsOf, refundStatusOf, type ReturnCase } from "../../lib/returns";
import { ReceiveAtStoreDialog } from "../../components/admin/ReceiveAtStoreDialog";
import type { Order } from "../../lib/types";

export const Route = createFileRoute("/admin/delivery-tracking")({
  head: () => ({ meta: [{ title: "Delivery tracking — Mithara Admin" }] }),
  component: DeliveryTrackingPage,
});

const sectionTitle = "mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground";

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 font-serif text-2xl font-semibold text-foreground">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function DeliveryTrackingPage() {
  const [range, setRange] = useState<RangeKey>("today");
  const [person, setPerson] = useState<string>("all");
  // Everything starts from what was loaded last time (or the sign-in warm-up) and refreshes quietly.
  const [records, setRecords] = useState<Order[]>(() => cacheGet<Order[]>(deliveryRecordsKey("today")) ?? []);
  const [waiting, setWaiting] = useState<Order[]>(() => cacheGet<Order[]>(DELIVERY_WAITING_CACHE_KEY) ?? []);
  const [loading, setLoading] = useState(() => !hasCache(deliveryRecordsKey("today")));
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [cases, setCases] = useState<ReturnCase[]>(() => cacheGet<ReturnCase[]>(RETURNS_CACHE_KEY) ?? []);
  const [receiving, setReceiving] = useState<ReturnCase | null>(null);

  const load = useCallback(
    async (silent = true) => {
      if (!silent) setLoading(true);
      try {
        const [rec, wait] = await Promise.all([fetchDeliveryRecords(rangeStart(range)), fetchWaitingForDelivery()]);
        cacheSet(deliveryRecordsKey(range), rec);
        cacheSet(DELIVERY_WAITING_CACHE_KEY, wait);
        setRecords(rec);
        setWaiting(wait);
        setFailed(false);
        // Return pickups: loaded on their own so a problem here never hides the deliveries above.
        fetchReturnCases(300)
          .then((c) => {
            cacheSet(RETURNS_CACHE_KEY, c);
            setCases(c);
          })
          .catch(() => undefined);
      } catch (err) {
        console.error("Delivery tracking load error:", err);
        setFailed(true);
        if (!silent) toast.error("Could not load delivery tracking");
      } finally {
        setLoading(false);
      }
    },
    [range],
  );

  useEffect(() => {
    // Switching range: show that range's last result at once if we have one, then refresh it quietly.
    const cached = cacheGet<Order[]>(deliveryRecordsKey(range));
    setRecords(cached ?? []);
    void load(!!cached);
  }, [load, range]);
  useOrdersRealtime(() => void load(true));
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of statsByPerson(records)) m.set(p.id, p.name);
    for (const c of cases) if (c.pickup_by && !m.has(c.pickup_by)) m.set(c.pickup_by, c.pickup_by_name ?? "Delivery person");
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [records, cases]);
  // Per-person figures for the table below (delivered, average, fastest, slowest, wait). `people` above only holds
  // id + name for the filter, so the table must not read the figures from it.
  const personStats = useMemo(() => statsByPerson(records.filter((o) => o.status !== "cancelled")), [records]);
  const pickups = useMemo(() => cases.filter((c) => c.pickup_required && c.status !== "cancelled"), [cases]);
  const pickupsWaiting = useMemo(() => pickups.filter((c) => c.pickup_status === "pending"), [pickups]);
  const notAtStore = useMemo(
    () => pickups.filter((c) => c.pickup_status === "picked_up" && !c.received_at_store_at && (person === "all" || c.pickup_by === person)),
    [pickups, person],
  );
  const pickupHistory = useMemo(() => {
    const since = rangeStart(range).getTime();
    return pickups
      .filter((c) => c.pickup_status === "picked_up" && c.pickup_at && new Date(c.pickup_at).getTime() >= since)
      .filter((c) => person === "all" || c.pickup_by === person)
      .sort((a, b) => (b.pickup_at ?? "").localeCompare(a.pickup_at ?? ""));
  }, [pickups, range, person]);
  const shown = useMemo(
    () => records.filter((o) => o.status !== "cancelled" && (person === "all" || o.out_for_delivery_by === person)),
    [records, person],
  );
  const onRoad = useMemo(() => records.filter((o) => o.status === "new"), [records]);
  const stats = useMemo(() => statsFor(shown), [shown]);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl font-semibold text-foreground">Delivery tracking</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Who is out delivering, which orders, when they left and how long each delivery took.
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

      {failed && (
        <p className="rounded-2xl border border-border bg-muted/50 px-4 py-3 text-sm text-foreground">
          Delivery tracking could not load. Check that the database updates 022, 023 and 024 have been run.
        </p>
      )}

      {/* On the road right now */}
      <section>
        <h2 className={sectionTitle}>On the road now ({onRoad.length})</h2>
        {onRoad.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
            Nobody is out delivering right now.
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {onRoad.map((o) => (
              <article key={o.id} className="rounded-2xl border border-emerald-500/30 bg-card p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold tracking-wide text-muted-foreground">{o.order_number}</p>
                    <p className="text-base font-semibold text-foreground">{o.customer_name}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                    <Truck className="h-3.5 w-3.5" />
                    {o.out_for_delivery_by_name ?? "Delivery person"}
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <dt className="text-muted-foreground">Left at</dt>
                    <dd className="font-medium text-foreground">{fmtTime(o.out_for_delivery_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">On the road</dt>
                    <dd className="font-medium text-foreground">{formatDuration(tripMs(o, now))}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Amount</dt>
                    <dd className="font-medium text-foreground">
                      {formatINR(o.total_inr)} · {o.payment_status === "paid" ? "paid" : "collect at door"}
                    </dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Ready, nobody has taken it yet */}
      {waiting.length > 0 && (
        <section>
          <h2 className={sectionTitle}>Ready, waiting for a delivery person ({waiting.length})</h2>
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {waiting.map((o) => (
              <div key={o.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="font-medium text-foreground">
                  {o.order_number} · {o.customer_name}
                </span>
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Clock className="h-3.5 w-3.5" />
                  {o.ready_at ? `ready ${formatDuration(now - new Date(o.ready_at).getTime())} ago` : "ready"}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Return pickups: waiting for someone to collect, and collected but not yet back at the store */}
      {(pickupsWaiting.length > 0 || notAtStore.length > 0) && (
        <section className="space-y-4">
          <h2 className={sectionTitle}>Return pickups needing attention</h2>
          {pickupsWaiting.length > 0 && (
            <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              <p className="px-4 py-2 text-xs font-semibold text-muted-foreground">Waiting for a delivery person ({pickupsWaiting.length})</p>
              {pickupsWaiting.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <span className="font-medium text-foreground">
                    {c.case_number} · {c.customer_name} · {c.order_number}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Return recorded {fmtDayTime(c.created_at)} · {formatDuration(now - new Date(c.created_at).getTime())} ago
                  </span>
                </div>
              ))}
            </div>
          )}
          {notAtStore.length > 0 && (
            <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              <p className="px-4 py-2 text-xs font-semibold text-muted-foreground">Collected, not yet received at the store ({notAtStore.length})</p>
              {notAtStore.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <span>
                    <span className="font-medium text-foreground">
                      {c.case_number} · {c.customer_name} · {c.order_number}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      Collected by {c.pickup_by_name ?? "—"} · {fmtDayTime(c.pickup_at)}
                    </span>
                  </span>
                  <button
                    onClick={() => setReceiving(c)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#282345] px-3.5 py-1.5 text-xs font-semibold text-[#282345] hover:bg-[#282345]/5"
                  >
                    <PackageCheck className="h-3.5 w-3.5" /> Item received at store
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* History */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={`${sectionTitle} mb-0`}>History</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex overflow-hidden rounded-full border border-border bg-card text-xs font-medium">
              {(Object.keys(RANGE_LABEL) as RangeKey[]).map((r) => (
                <button
                  key={r}
                  onClick={() => setRange(r)}
                  className={`px-3.5 py-1.5 transition ${range === r ? "bg-[#282345] text-white" : "text-foreground hover:bg-muted"}`}
                >
                  {RANGE_LABEL[r]}
                </button>
              ))}
            </div>
            <select
              value={person}
              onChange={(e) => setPerson(e.target.value)}
              className="rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground"
              aria-label="Delivery person"
            >
              <option value="all">Everyone</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading && records.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Delivered" value={String(stats.delivered)} sub={stats.onRoad ? `${stats.onRoad} still out` : undefined} />
              <Stat label="Average delivery time" value={formatDuration(stats.avgMs)} sub="leaving → handed over" />
              <Stat
                label="Fastest · slowest"
                value={`${formatDuration(stats.fastestMs)} · ${formatDuration(stats.slowestMs)}`}
              />
              <Stat label="Average wait before leaving" value={formatDuration(stats.avgWaitMs)} sub="ready → picked up" />
            </div>

            {person === "all" && personStats.length > 0 && (
              <div className="overflow-x-auto rounded-2xl border border-border bg-card">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Delivery person</th>
                      <th className="px-4 py-2.5 font-semibold">Delivered</th>
                      <th className="px-4 py-2.5 font-semibold">Avg. time</th>
                      <th className="px-4 py-2.5 font-semibold">Fastest</th>
                      <th className="px-4 py-2.5 font-semibold">Slowest</th>
                      <th className="px-4 py-2.5 font-semibold">Avg. wait to leave</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {personStats.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-2.5 font-medium text-foreground">
                          {p.name}
                          {p.onRoad > 0 && <span className="ml-2 text-xs font-normal text-emerald-700">out now</span>}
                        </td>
                        <td className="px-4 py-2.5">{p.delivered}</td>
                        <td className="px-4 py-2.5">{formatDuration(p.avgMs)}</td>
                        <td className="px-4 py-2.5">{formatDuration(p.fastestMs)}</td>
                        <td className="px-4 py-2.5">{formatDuration(p.slowestMs)}</td>
                        <td className="px-4 py-2.5">{formatDuration(p.avgWaitMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {shown.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                No deliveries in this period.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border bg-card">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Order</th>
                      <th className="px-4 py-2.5 font-semibold">Delivery person</th>
                      <th className="px-4 py-2.5 font-semibold">Ready</th>
                      <th className="px-4 py-2.5 font-semibold">Left</th>
                      <th className="px-4 py-2.5 font-semibold">Delivered</th>
                      <th className="px-4 py-2.5 font-semibold">Wait to leave</th>
                      <th className="px-4 py-2.5 font-semibold">
                        <span className="inline-flex items-center gap-1">
                          <Timer className="h-3.5 w-3.5" /> Delivery time
                        </span>
                      </th>
                      <th className="px-4 py-2.5 font-semibold">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {shown.map((o) => (
                      <tr key={o.id}>
                        <td className="px-4 py-2.5">
                          <span className="font-medium text-foreground">{o.order_number}</span>
                          <span className="block text-xs text-muted-foreground">{o.customer_name}</span>
                        </td>
                        <td className="px-4 py-2.5">{o.out_for_delivery_by_name ?? "—"}</td>
                        <td className="px-4 py-2.5">{fmtDayTime(o.ready_at)}</td>
                        <td className="px-4 py-2.5">{fmtDayTime(o.out_for_delivery_at)}</td>
                        <td className="px-4 py-2.5">
                          {o.status === "completed" ? fmtDayTime(deliveredAtOf(o)) : <span className="text-emerald-700">On the road</span>}
                        </td>
                        <td className="px-4 py-2.5">{formatDuration(waitBeforeLeavingMs(o))}</td>
                        <td className="px-4 py-2.5 font-medium text-foreground">{formatDuration(tripMs(o, now))}</td>
                        <td className="px-4 py-2.5">{formatINR(o.total_inr)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        <div className="space-y-3 pt-2">
          <h3 className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">Return pickups collected</h3>
          {pickupHistory.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
              No return pickups collected in this period.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-border bg-card">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Return</th>
                    <th className="px-4 py-2.5 font-semibold">Collected by</th>
                    <th className="px-4 py-2.5 font-semibold">Collected</th>
                    <th className="px-4 py-2.5 font-semibold">Brought back by</th>
                    <th className="px-4 py-2.5 font-semibold">Received at store</th>
                    <th className="px-4 py-2.5 font-semibold">Refund</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pickupHistory.map((c) => {
                    const rs = refundStatusOf(refundFactsOf(c));
                    return (
                      <tr key={c.id}>
                        <td className="px-4 py-2.5">
                          <span className="font-medium text-foreground">{c.case_number}</span>
                          <span className="block text-xs text-muted-foreground">
                            {c.customer_name} · {c.order_number}
                          </span>
                        </td>
                        <td className="px-4 py-2.5">{c.pickup_by_name ?? "—"}</td>
                        <td className="px-4 py-2.5">{fmtDayTime(c.pickup_at)}</td>
                        <td className="px-4 py-2.5">{c.received_at_store_at ? (c.brought_back_by_name ?? c.pickup_by_name ?? "—") : "—"}</td>
                        <td className="px-4 py-2.5">
                          {c.received_at_store_at ? (
                            <>
                              {fmtDayTime(c.received_at_store_at)}
                              <span className="block text-xs text-muted-foreground">by {c.received_by_name ?? "—"}</span>
                            </>
                          ) : (
                            <span className="text-muted-foreground">Not yet at store</span>
                          )}
                        </td>
                        <td className={`px-4 py-2.5 font-medium ${REFUND_TONE_CLASS[rs.tone]}`}>{rs.label}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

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
    </div>
  );
}
