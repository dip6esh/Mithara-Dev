/**
 * Delivery tracking: who took which home delivery, when they left, and how long it took.
 * Needs migrations 022 (who took it, when they left) and 024 (ready / delivered times).
 */
import { supabase } from "./supabase";
import type { Order } from "./types";

export type RangeKey = "today" | "7d" | "30d";
export const RANGE_LABEL: Record<RangeKey, string> = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days" };

/** Start of the chosen range, in the viewer's own time. */
export function rangeStart(r: RangeKey): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (r === "7d") d.setDate(d.getDate() - 6);
  if (r === "30d") d.setDate(d.getDate() - 29);
  return d;
}

const COLS =
  "id, order_number, customer_name, customer_phone, total_inr, status, payment_status, paid_via, delivery_type, address_snapshot, " +
  "is_exchange, is_replacement, created_at, updated_at, kitchen_status, ready_at, out_for_delivery_by, out_for_delivery_by_name, " +
  "out_for_delivery_at, delivered_at";

/**
 * What the Deliveries page lists: every open home delivery, plus only the few most recently handed over.
 * Two small queries run at the same time (one big "everything" query gets slower with every order ever placed).
 * Shared by the page and the sign-in warm-up, so both always ask for the same thing.
 */
export async function fetchDeliveriesBoard(): Promise<{ rows: Order[]; error: unknown }> {
  const base = () => supabase.from("orders").select("*, order_items(*)").eq("delivery_type", "delivery");
  const [openRes, doneRes] = await Promise.all([
    base().eq("status", "new").order("created_at", { ascending: true }).limit(100),
    base().eq("status", "completed").order("updated_at", { ascending: false }).limit(15),
  ]);
  const error = openRes.error ?? doneRes.error;
  const rows = [...((openRes.data as Order[]) ?? []), ...((doneRes.data as Order[]) ?? [])];
  return { rows, error };
}

/** Every home delivery taken in the range (optionally only one person's), newest first. */
export async function fetchDeliveryRecords(since: Date, personId?: string): Promise<Order[]> {
  let q = supabase
    .from("orders")
    .select(COLS)
    .eq("delivery_type", "delivery")
    .not("out_for_delivery_by", "is", null)
    .gte("out_for_delivery_at", since.toISOString())
    .order("out_for_delivery_at", { ascending: false })
    .limit(1000);
  if (personId) q = q.eq("out_for_delivery_by", personId);
  const { data, error } = await q;
  if (error) throw error;
  return (data as unknown as Order[]) ?? [];
}

/** Ready home deliveries that nobody has taken yet. */
export async function fetchWaitingForDelivery(): Promise<Order[]> {
  const { data, error } = await supabase
    .from("orders")
    .select(COLS)
    .eq("delivery_type", "delivery")
    .eq("status", "new")
    .eq("kitchen_status", "ready")
    .is("out_for_delivery_by", null)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw error;
  return (data as unknown as Order[]) ?? [];
}

const ms = (iso?: string | null) => (iso ? new Date(iso).getTime() : null);

/** When it was handed over (orders delivered before migration 024 fall back to their last update). */
export const deliveredAtOf = (o: Order): string | null => (o.status === "completed" ? (o.delivered_at ?? o.updated_at) : null);

/** Time on the road: from leaving until handed over (or until now, if still out). */
export function tripMs(o: Order, now = Date.now()): number | null {
  const left = ms(o.out_for_delivery_at);
  if (left === null) return null;
  const end = o.status === "completed" ? ms(deliveredAtOf(o)) : o.status === "new" ? now : null;
  return end === null ? null : Math.max(0, end - left);
}

/** Time the food waited ready before a delivery person took it. */
export function waitBeforeLeavingMs(o: Order): number | null {
  const ready = ms(o.ready_at);
  const left = ms(o.out_for_delivery_at);
  return ready === null || left === null ? null : Math.max(0, left - ready);
}

export function formatDuration(value: number | null): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const m = Math.round(value / 60000);
  if (m < 1) return "under 1 min";
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

export const fmtTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "—";

export const fmtDayTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export type Stats = {
  delivered: number;
  onRoad: number;
  avgMs: number | null;
  fastestMs: number | null;
  slowestMs: number | null;
  avgWaitMs: number | null;
};

export function statsFor(records: Order[]): Stats {
  const done = records.filter((o) => o.status === "completed");
  const trips = done.map((o) => tripMs(o)).filter((x): x is number => x !== null);
  const waits = records.map(waitBeforeLeavingMs).filter((x): x is number => x !== null);
  return {
    delivered: done.length,
    onRoad: records.filter((o) => o.status === "new").length,
    avgMs: avg(trips),
    fastestMs: trips.length ? Math.min(...trips) : null,
    slowestMs: trips.length ? Math.max(...trips) : null,
    avgWaitMs: avg(waits),
  };
}

export type PersonStats = Stats & { id: string; name: string };

export function statsByPerson(records: Order[]): PersonStats[] {
  const by = new Map<string, Order[]>();
  for (const o of records) {
    if (!o.out_for_delivery_by) continue;
    by.set(o.out_for_delivery_by, [...(by.get(o.out_for_delivery_by) ?? []), o]);
  }
  return [...by.entries()]
    .map(([id, rows]) => ({ id, name: rows.find((r) => r.out_for_delivery_by_name)?.out_for_delivery_by_name ?? "Delivery person", ...statsFor(rows) }))
    .sort((a, b) => b.delivered - a.delivered || a.name.localeCompare(b.name));
}
