import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Clock, Loader2, RefreshCw, Timer, Truck } from "lucide-react";
import { toast } from "sonner";
import { useOrdersRealtime } from "../../hooks/useAdminOrders";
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
  const [records, setRecords] = useState<Order[]>([]);
  const [waiting, setWaiting] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(
    async (silent = true) => {
      if (!silent) setLoading(true);
      try {
        const [rec, wait] = await Promise.all([fetchDeliveryRecords(rangeStart(range)), fetchWaitingForDelivery()]);
        setRecords(rec);
        setWaiting(wait);
        setFailed(false);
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
    void load(false);
  }, [load]);
  useOrdersRealtime(() => void load(true));
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const people = useMemo(() => statsByPerson(records), [records]);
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
        <p className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-foreground">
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
                <span className="inline-flex items-center gap-1 text-xs text-amber-700">
                  <Clock className="h-3.5 w-3.5" />
                  {o.ready_at ? `ready ${formatDuration(now - new Date(o.ready_at).getTime())} ago` : "ready"}
                </span>
              </div>
            ))}
          </div>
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

            {person === "all" && people.length > 0 && (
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
                    {people.map((p) => (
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
      </section>
    </div>
  );
}
