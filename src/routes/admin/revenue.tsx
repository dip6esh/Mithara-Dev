import { useState, useEffect, useRef } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { supabase } from "../../lib/supabase";
import { cacheGet, cacheSet, hasCache, useCachedState } from "../../lib/adminCache";
import { Order } from "../../lib/types";
import {
  fetchRefundsSince,
  fetchReplacementCostSince,
  fetchReturnedItemsSince,
  type ReturnedItemRow,
} from "../../lib/returns";
import { Download } from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import { toast } from "sonner";
import { PageHeader } from "../../components/admin/ui";
import { useOrdersRealtime } from "../../hooks/useAdminOrders";

export const Route = createFileRoute("/admin/revenue")({
  head: () => ({
    meta: [{ title: "Mithara Admin — Reports" }],
  }),
  component: AdminRevenuePage,
});

type Range = "today" | "7d" | "30d" | "all" | "custom";

/** yyyy-mm-dd by this computer's calendar. */
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
type Buyer = { customer_phone: string | null; customer_id: string | null; created_at: string; is_replacement: boolean | null };
const buyerKey = (o: { customer_phone?: string | null; customer_id?: string | null }) =>
  (o.customer_phone ?? "").replace(/\D/g, "").slice(-10) || o.customer_id || "";
const RANGES: [Range, string][] = [["today", "Today"], ["7d", "7 days"], ["30d", "30 days"], ["all", "All time"]];

type ProductSales = {
  name: string;
  qty: number;
  revenue: number;
};

/** Everything the revenue page reads from an order, and nothing more. */
const REVENUE_COLS =
  "id, order_number, created_at, status, total_inr, payment_method, payment_status, delivery_type, customer_name, customer_phone, is_replacement, discount_inr, delivery_fee_inr, tax_inr, source, paid_via, order_items(name, qty, unit_price)";

function AdminRevenuePage() {
  const [orders, setOrders] = useState<Order[]>(() => cacheGet<Order[]>("admin:revenue:30d") ?? []);
  const [isLoading, setIsLoading] = useState(() => !hasCache("admin:revenue:30d"));
  const [timeRange, setTimeRange] = useState<Range>("30d");
  // Refunds paid (credit notes) come off the sales figures on the day they were paid.
  type RevenueExtras = {
    refunds: Array<{ total_inr: number; issued_at: string }>;
    returnedItems: ReturnedItemRow[];
    replCost: { count: number; total: number };
  };
  const cachedExtras = cacheGet<RevenueExtras>("admin:revenue:extras:30d");
  const [refunds, setRefunds] = useState<Array<{ total_inr: number; issued_at: string }>>(() => cachedExtras?.refunds ?? []);
  // Items taken back (refunded / exchanged) come off the item sales; free replacements are shown as a cost.
  const [returnedItems, setReturnedItems] = useState<ReturnedItemRow[]>(() => cachedExtras?.returnedItems ?? []);
  const [replCost, setReplCost] = useState<{ count: number; total: number }>(() => cachedExtras?.replCost ?? { count: 0, total: 0 });

  const [dates, setDates] = useState(() => ({ from: isoDay(new Date(new Date().setDate(1))), to: isoDay(new Date()) }));
  const [history, setHistory] = useState<Buyer[] | null>(null);
  const latest = useRef(0);

  const fetchRevenueData = async (range: Range) => {
    const request = ++latest.current; // an older, slower answer must not overwrite a newer one
    const key = range === "custom" ? `custom:${dates.from}` : range;
    const until = rangeEnd(range);
    // Show this range's last result immediately (if we have one) and refresh it quietly.
    const cached = cacheGet<Order[]>(`admin:revenue:${key}`);
    if (cached) {
      setOrders(cached);
      const ex = cacheGet<RevenueExtras>(`admin:revenue:extras:${key}:${range === "custom" ? dates.to : ""}`);
      if (ex) {
        setRefunds(ex.refunds);
        setReturnedItems(ex.returnedItems);
        setReplCost(ex.replCost);
      }
      setIsLoading(false);
    } else {
      setIsLoading(true);
    }
    try {
      // Start the refund / return figures at the same time as the orders instead of after them.
      const sinceIso = rangeStart(range)?.toISOString() ?? null;
      const extrasPromise = Promise.all([fetchRefundsSince(sinceIso), fetchReturnedItemsSince(sinceIso), fetchReplacementCostSince(sinceIso, until?.toISOString() ?? null)]);
      extrasPromise.catch(() => undefined); // handled below; this only stops a stray warning if the orders fail first

      // Only the fields the page uses (not whole orders), a page of 1,000 at a time: Supabase stops at 1,000 rows per
      // request, so one big query silently dropped the NEWEST orders once a busy month passed 1,000 orders.
      const PAGE = 1000;
      const STATUSES = ["new", "completed"];
      const fetchPage = async (from: number): Promise<Order[]> => {
        let query = supabase
          .from("orders")
          .select(REVENUE_COLS)
          .in("status", STATUSES)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        // Only download the window being shown (plus a day of slack for timezones).
        if (sinceIso) query = query.gte("created_at", sinceIso);
        const { data, error } = await query;
        if (error) throw error;
        return (data as unknown as Order[]) || [];
      };
      // The first page and the total count are asked for together. A shop with under 1,000 orders in the window is done
      // after that one round trip (as before). A busy month's remaining pages are then fetched all at once instead of
      // one after the other.
      let countQuery = supabase.from("orders").select("id", { count: "exact", head: true }).in("status", STATUSES);
      if (sinceIso) countQuery = countQuery.gte("created_at", sinceIso);
      const [firstPage, countRes] = await Promise.all([fetchPage(0), countQuery]);
      let fetched: Order[] = firstPage;
      let lastLen = firstPage.length;
      let nextFrom = PAGE;
      const total = countRes.error ? null : countRes.count;
      if (lastLen === PAGE && total && total > PAGE) {
        const starts: number[] = [];
        for (let f = PAGE; f < total; f += PAGE) starts.push(f);
        const rest = await Promise.all(starts.map(fetchPage));
        for (const page of rest) fetched = fetched.concat(page);
        lastLen = rest[rest.length - 1].length;
        nextFrom = starts[starts.length - 1] + PAGE;
      }
      // If the last page was full (new orders arrived meanwhile, or the count was unavailable), keep reading until a short page.
      for (let from = nextFrom; lastLen === PAGE; from += PAGE) {
        const page = await fetchPage(from);
        fetched = fetched.concat(page);
        lastLen = page.length;
      }
      // Orders can change state while pages load; never count one twice.
      const seenIds = new Set<string>();
      const all = fetched.filter((o) => !seenIds.has(o.id) && !!seenIds.add(o.id));
      // Free replacement orders are not sales: leave them out of every figure.
      const sales = all.filter((o) => !o.is_replacement);
      cacheSet(`admin:revenue:${key}`, sales);
      if (request !== latest.current) return;
      setOrders(sales);
      const [refundRows, returnedRows, replacements] = await extrasPromise;
      cacheSet(`admin:revenue:extras:${key}:${range === "custom" ? dates.to : ""}`, { refunds: refundRows, returnedItems: returnedRows, replCost: replacements });
      if (request !== latest.current) return;
      setRefunds(refundRows);
      setReturnedItems(returnedRows);
      setReplCost(replacements);
    } catch (err: any) {
      console.error(err);
      toast.error("Failed to load revenue metrics");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRevenueData(timeRange);
  }, [timeRange, dates]);

  const [cancelled, setCancelled] = useState<number | null>(null);

  // Start of the period, by this computer's calendar (not UTC, which starts the day at 5:30 am in India).
  function rangeStart(range: Range) {
    if (range === "all") return null;
    if (range === "custom") return new Date(`${dates.from}T00:00:00`);
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (range === "today" ? 0 : range === "7d" ? 6 : 29));
    return d;
  }
  /** First moment AFTER the period; null means "up to now". */
  function rangeEnd(range: Range) {
    if (range !== "custom") return null;
    const d = new Date(`${dates.to}T00:00:00`);
    d.setDate(d.getDate() + 1);
    return d;
  }

  useEffect(() => {
    let stale = false;
    setCancelled(null);
    let q = supabase.from("orders").select("id", { count: "exact", head: true }).eq("status", "cancelled");
    const from = rangeStart(timeRange);
    if (from) q = q.gte("created_at", from.toISOString());
    const until = rangeEnd(timeRange);
    if (until) q = q.lt("created_at", until.toISOString());
    void q.then(({ count, error }) => !stale && !error && setCancelled(count ?? 0));
    return () => {
      stale = true;
    };
  }, [timeRange, dates, orders]);

  // Every past order's phone number and date, to tell new customers from repeat ones.
  useEffect(() => {
    let stale = false;
    (async () => {
      const all: Buyer[] = [];
      for (let start = 0; ; start += 1000) {
        const { data, error } = await supabase
          .from("orders")
          .select("customer_phone, customer_id, created_at, is_replacement")
          .in("status", ["new", "completed"])
          .order("created_at")
          .order("id")
          .range(start, start + 999);
        if (error || stale) return;
        all.push(...((data ?? []) as Buyer[]));
        if ((data ?? []).length < 1000) break;
      }
      if (!stale) setHistory(all.filter((o) => !o.is_replacement));
    })();
    return () => {
      stale = true;
    };
  }, [orders]);

  // New sales, refunds, exchanges and credit notes change these figures: refresh when any of them change.
  useOrdersRealtime(() => void fetchRevenueData(timeRange));

  const formatINR = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

  const from = rangeStart(timeRange);
  const until = rangeEnd(timeRange);
  const inRange = (iso: string) => (!from || new Date(iso) >= from) && (!until || new Date(iso) < until);
  const filteredOrders = orders.filter((o) => inRange(o.created_at));
  const periodRefunds = refunds.filter((r) => inRange(r.issued_at));

  const sum = (list: Order[], pick: (o: any) => number | null | undefined = (o) => o.total_inr) =>
    list.reduce((n, o) => n + (pick(o) || 0), 0);
  const gross = sum(filteredOrders);
  const refunded = periodRefunds.reduce((n, r) => n + r.total_inr, 0);
  const count = filteredOrders.length;
  const paid = filteredOrders.filter((o) => o.payment_status === "paid");
  const unpaid = filteredOrders.filter((o) => o.payment_status !== "paid");

  // One row per group: how many orders and how much money.
  const split = (list: Order[], label: (o: any) => string) => {
    const groups = new Map<string, Order[]>();
    list.forEach((o) => groups.set(label(o), [...(groups.get(label(o)) ?? []), o]));
    return [...groups].map(([name, g]) => [name, `${g.length} · ${formatINR(sum(g))}`] as const);
  };
  const METHOD: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card" };
  const SOURCE: Record<string, string> = { website: "Website", phone: "Phone", walk_in: "Walk-in" };

  // New: this is their only order so far. Repeat: they have ordered at least twice (by the end of the period).
  const ordersSoFar = new Map<string, number>();
  history?.forEach((o) => {
    const k = buyerKey(o);
    if (k && (!until || new Date(o.created_at) < until)) ordersSoFar.set(k, (ordersSoFar.get(k) ?? 0) + 1);
  });
  const buyers = [...new Set(filteredOrders.map(buyerKey).filter(Boolean))];
  const repeat = buyers.filter((k) => (ordersSoFar.get(k) ?? 0) > 1);
  const noContact = filteredOrders.filter((o) => !buyerKey(o)).length;
  const customerRows: [string, string][] =
    !history || buyers.length === 0
      ? []
      : [
          ["New customers", String(buyers.length - repeat.length)],
          ["Repeat customers", String(repeat.length)],
          ["Repeat share", `${Math.round((repeat.length / buyers.length) * 100)}%`],
          ["Sales from repeat customers", formatINR(sum(filteredOrders.filter((o) => repeat.includes(buyerKey(o)))))],
          ...(noContact ? [["Orders without a phone number", String(noContact)] as [string, string]] : []),
        ];

  const hours = new Map<number, number>();
  filteredOrders.forEach((o) => {
    const h = new Date(o.created_at).getHours();
    hours.set(h, (hours.get(h) || 0) + 1);
  });
  const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
  const busiest = [...hours]
    .sort((x, y) => y[1] - x[1])
    .slice(0, 3)
    .map(([h, n]) => [`${hourLabel(h)} to ${hourLabel((h + 1) % 24)}`, `${n} orders`] as const);

  const daily = new Map<string, number>();
  const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { month: "short", day: "numeric" });
  filteredOrders.forEach((o) => daily.set(dayKey(o.created_at), (daily.get(dayKey(o.created_at)) || 0) + (o.total_inr || 0)));
  periodRefunds.forEach((r) => {
    const d = dayKey(r.issued_at);
    if (daily.has(d)) daily.set(d, Math.max(0, daily.get(d)! - r.total_inr));
  });
  const chartData = [...daily].map(([date, sales]) => ({ date, sales }));

  const products = new Map<string, ProductSales>();
  filteredOrders.forEach((o) =>
    o.order_items?.forEach((i) => {
      const p = products.get(i.name) ?? { name: i.name, qty: 0, revenue: 0 };
      p.qty += i.qty;
      p.revenue += i.unit_price * i.qty;
      products.set(i.name, p);
    }),
  );
  returnedItems
    .filter((r) => r.completed_at && inRange(r.completed_at))
    .forEach((r) => {
      const p = products.get(r.name);
      if (!p) return;
      p.qty -= r.qty;
      p.revenue -= r.unit_price * r.qty;
    });
  const topProducts = [...products.values()].filter((p) => p.qty > 0).sort((x, y) => y.revenue - x.revenue);

  // Export to CSV
  const handleExportCSV = () => {
    if (filteredOrders.length === 0) {
      toast.error("No orders to export");
      return;
    }

    const headers = [
      "Order Number",
      "Date",
      "Customer Name",
      "Customer Phone",
      "Delivery Type",
      "Payment Method",
      "Payment Status",
      "Status",
      "Total INR",
    ];

    const rows = filteredOrders.map((o) => [
      o.order_number,
      new Date(o.created_at).toISOString(),
      `"${o.customer_name?.replace(/"/g, '""')}"`,
      `"${o.customer_phone}"`,
      o.delivery_type,
      o.payment_method,
      o.payment_status,
      o.status,
      o.total_inr,
    ]);

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute(
      "download",
      `mithara_sales_report_${new Date().toISOString().split("T")[0]}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Sales report exported successfully");
  };

  const panel = "rounded-2xl border border-border bg-card p-5";
  const heading = "text-base font-semibold text-foreground";
  const table = (title: string, rows: ReadonlyArray<readonly [string, string]>) => (
    <section className={panel}>
      <h2 className={heading}>{title}</h2>
      <dl className="mt-2 divide-y divide-border text-sm">
        {rows.length === 0 && <p className="py-2 text-muted-foreground">Nothing in this period.</p>}
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 py-2">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-medium tabular-nums text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );

  return (
    <div className="space-y-5">
      <PageHeader title="Reports" />
      <div className="flex flex-wrap items-center justify-end gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-full border border-border bg-card p-1">
            {RANGES.map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTimeRange(key)}
                aria-pressed={timeRange === key}
                className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium ${timeRange === key ? "bg-[#282345] text-white" : "text-muted-foreground hover:text-foreground"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button onClick={handleExportCSV} className="flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-2 text-[13px] font-medium text-foreground hover:bg-secondary">
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
        {([["This month", 0], ["Last month", 1]] as const).map(([label, back]) => (
          <button
            key={label}
            onClick={() => {
              const now = new Date();
              setDates({
                from: isoDay(new Date(now.getFullYear(), now.getMonth() - back, 1)),
                to: isoDay(back ? new Date(now.getFullYear(), now.getMonth(), 0) : now),
              });
              setTimeRange("custom");
            }}
            className="rounded-full border border-border bg-card px-3.5 py-1.5 font-medium text-foreground hover:bg-secondary"
          >
            {label}
          </button>
        ))}
        {(["from", "to"] as const).map((end) => (
          <label key={end} className="flex items-center gap-1.5">
            {end === "from" ? "From" : "To"}
            <input
              type="date"
              value={dates[end]}
              min={end === "to" ? dates.from : undefined}
              max={end === "from" ? dates.to : isoDay(new Date())}
              onChange={(e) => {
                if (!e.target.value) return;
                setDates((d) => ({ ...d, [end]: e.target.value }));
                setTimeRange("custom");
              }}
              className="rounded-lg border border-border bg-card px-2 py-1.5 text-foreground"
            />
          </label>
        ))}
        {timeRange === "custom" && <span className="font-medium text-foreground">Showing your dates</span>}
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Loading figures…</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Net sales", formatINR(gross - refunded), "after refunds"],
          ["Orders", String(count), cancelled === null ? "" : `${cancelled} cancelled`],
          ["Average order", formatINR(count ? gross / count : 0), "before refunds"],
          ["Not yet paid", formatINR(sum(unpaid)), `${unpaid.length} orders`],
        ].map(([label, value, note]) => (
          <div key={label} className={panel}>
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{value}</p>
            <p className="text-xs text-muted-foreground">{note}</p>
          </div>
        ))}
      </div>

      <section className={panel}>
        <h2 className={heading}>Sales by day</h2>
        <div className="mt-3 h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="date" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `₹${v}`} />
              <Tooltip formatter={(v: any) => [formatINR(Number(v)), "Sales"]} />
              <Bar dataKey="sales" fill="#d39c54" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {table("Money breakdown", [
          ["Order totals", formatINR(gross)],
          ["Discounts given", formatINR(sum(filteredOrders, (o) => o.discount_inr))],
          ["Delivery fees", formatINR(sum(filteredOrders, (o) => o.delivery_fee_inr))],
          ["Tax (GST)", formatINR(sum(filteredOrders, (o) => o.tax_inr))],
          ["Refunds paid", formatINR(refunded)],
          ["Free replacements", `${replCost.count} · ${formatINR(replCost.total)}`],
        ])}
        {table("Money received, by method", split(paid, (o) => METHOD[o.paid_via || o.payment_method] ?? "Other"))}
        {table("Where orders came from", split(filteredOrders, (o) => SOURCE[o.source] ?? "Website"))}
        {table("Delivery and pickup", split(filteredOrders, (o) => (o.delivery_type === "pickup" ? "Pickup" : "Delivery")))}
        {table("Customers", customerRows)}
        {table("Busiest hours", busiest)}
        {table("Top items", topProducts.slice(0, 10).map((p) => [p.name, `${p.qty} sold · ${formatINR(p.revenue)}`] as const))}
      </div>
    </div>
  );
}
