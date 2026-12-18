import { useState, useEffect } from "react";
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
import {
  TrendingUp,
  Download,
  Calendar,
  CreditCard,
  PieChart as PieChartIcon,
  ShoppingBag,
  DollarSign,
  RefreshCw,
  Award,
} from "lucide-react";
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
import { useOrdersRealtime } from "../../hooks/useAdminOrders";

export const Route = createFileRoute("/admin/revenue")({
  head: () => ({
    meta: [{ title: "Mithara Admin — Reports" }],
  }),
  component: AdminRevenuePage,
});

type ProductSales = {
  name: string;
  qty: number;
  revenue: number;
};

/** Everything the revenue page reads from an order, and nothing more. */
const REVENUE_COLS =
  "id, order_number, created_at, status, total_inr, payment_method, payment_status, delivery_type, customer_name, customer_phone, is_replacement, order_items(name, qty, unit_price)";

function AdminRevenuePage() {
  const [orders, setOrders] = useState<Order[]>(() => cacheGet<Order[]>("admin:revenue:30d") ?? []);
  const [isLoading, setIsLoading] = useState(() => !hasCache("admin:revenue:30d"));
  const [timeRange, setTimeRange] = useState<"7d" | "30d" | "all">("30d");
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

  const fetchRevenueData = async (range: "7d" | "30d" | "all") => {
    // Show this range's last result immediately (if we have one) and refresh it quietly.
    const cached = cacheGet<Order[]>(`admin:revenue:${range}`);
    if (cached) {
      setOrders(cached);
      const ex = cacheGet<RevenueExtras>(`admin:revenue:extras:${range}`);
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
      const refundDays = range === "all" ? null : range === "7d" ? 8 : 31;
      const sinceIso = refundDays ? new Date(Date.now() - refundDays * 86_400_000).toISOString() : null;
      const extrasPromise = Promise.all([fetchRefundsSince(sinceIso), fetchReturnedItemsSince(sinceIso), fetchReplacementCostSince(sinceIso)]);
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
      cacheSet(`admin:revenue:${range}`, sales);
      setOrders(sales);
      const [refundRows, returnedRows, replacements] = await extrasPromise;
      cacheSet(`admin:revenue:extras:${range}`, { refunds: refundRows, returnedItems: returnedRows, replCost: replacements });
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
  }, [timeRange]);

  // New sales, refunds, exchanges and credit notes change these figures: refresh when any of them change.
  useOrdersRealtime(() => void fetchRevenueData(timeRange));

  const formatINR = (n: number) => "₹" + n.toLocaleString("en-IN");

  // Filter orders by timeRange
  const now = new Date();
  const filteredOrders = orders.filter((o) => {
    if (timeRange === "all") return true;
    const orderDate = new Date(o.created_at);
    const diffDays = (now.getTime() - orderDate.getTime()) / (1000 * 3600 * 24);
    if (timeRange === "7d") return diffDays <= 7;
    if (timeRange === "30d") return diffDays <= 30;
    return true;
  });

  // Calculate totals
  const inRange = (iso: string) => {
    if (timeRange === "all") return true;
    const diffDays = (now.getTime() - new Date(iso).getTime()) / (1000 * 3600 * 24);
    return diffDays <= (timeRange === "7d" ? 7 : 30);
  };
  const grossRevenue = filteredOrders.reduce((sum, o) => sum + (o.total_inr || 0), 0);
  const refundedTotal = refunds.filter((r) => inRange(r.issued_at)).reduce((sum, r) => sum + r.total_inr, 0);
  const totalRevenue = grossRevenue - refundedTotal; // sales after refunds
  const totalOrders = filteredOrders.length;
  const avgOrderValue = totalOrders > 0 ? Math.round(grossRevenue / totalOrders) : 0;

  // Today's metrics
  const todayStr = new Date().toISOString().split("T")[0];
  const todayOrders = orders.filter((o) => o.created_at.startsWith(todayStr));
  const todayRefunds = refunds.filter((r) => r.issued_at.startsWith(todayStr)).reduce((sum, r) => sum + r.total_inr, 0);
  const todayRevenue = todayOrders.reduce((sum, o) => sum + (o.total_inr || 0), 0) - todayRefunds;

  // Group daily revenue for chart
  const dailyMap = new Map<string, number>();
  filteredOrders.forEach((o) => {
    const d = new Date(o.created_at).toLocaleDateString("en-IN", {
      month: "short",
      day: "numeric",
    });
    dailyMap.set(d, (dailyMap.get(d) || 0) + (o.total_inr || 0));
  });

  // Refunds reduce the day they were paid
  refunds.filter((r) => inRange(r.issued_at)).forEach((r) => {
    const d = new Date(r.issued_at).toLocaleDateString("en-IN", { month: "short", day: "numeric" });
    if (dailyMap.has(d)) dailyMap.set(d, Math.max(0, (dailyMap.get(d) || 0) - r.total_inr));
  });

  const chartData = Array.from(dailyMap.entries()).map(([date, sales]) => ({
    date,
    sales,
  }));

  // Group by Product
  const productSalesMap = new Map<string, ProductSales>();
  filteredOrders.forEach((o) => {
    o.order_items?.forEach((item) => {
      const key = item.name;
      if (!productSalesMap.has(key)) {
        productSalesMap.set(key, { name: key, qty: 0, revenue: 0 });
      }
      const p = productSalesMap.get(key)!;
      p.qty += item.qty;
      p.revenue += item.unit_price * item.qty;
    });
  });

  // Items taken back and refunded / exchanged no longer count as sold.
  returnedItems
    .filter((r) => r.completed_at && inRange(r.completed_at))
    .forEach((r) => {
      const p = productSalesMap.get(r.name);
      if (!p) return;
      p.qty -= r.qty;
      p.revenue -= r.unit_price * r.qty;
    });
  for (const [k, p] of productSalesMap) if (p.qty <= 0) productSalesMap.delete(k);

  const topProducts = Array.from(productSalesMap.values()).sort(
    (a, b) => b.revenue - a.revenue
  );

  // Payment method breakdown
  const paymentBreakdown = {
    upi: filteredOrders.filter((o) => o.payment_method === "upi").length,
    cash: filteredOrders.filter((o) => o.payment_method === "cash").length,
    card: filteredOrders.filter((o) => o.payment_method === "card").length,
    other: filteredOrders.filter((o) => !["upi", "cash", "card"].includes(o.payment_method))
      .length,
  };

  // Export to CSV
  const handleExportCSV = () => {
    if (orders.length === 0) {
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

  return (
    <>
      <div className="space-y-8">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="font-serif text-2xl font-bold tracking-tight text-neutral-100 sm:text-3xl">
              Reports: revenue and sales
            </h1>
            <p className="mt-1 text-xs text-neutral-400">
              Track income, volume, average ticket size, and top dessert best sellers
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl bg-neutral-900 border border-neutral-800 p-1">
              <button
                onClick={() => setTimeRange("7d")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  timeRange === "7d"
                    ? "bg-amber-500 text-gold-foreground font-bold"
                    : "text-neutral-400 hover:text-foreground"
                }`}
              >
                7 Days
              </button>
              <button
                onClick={() => setTimeRange("30d")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  timeRange === "30d"
                    ? "bg-amber-500 text-gold-foreground font-bold"
                    : "text-neutral-400 hover:text-foreground"
                }`}
              >
                30 Days
              </button>
              <button
                onClick={() => setTimeRange("all")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  timeRange === "all"
                    ? "bg-amber-500 text-gold-foreground font-bold"
                    : "text-neutral-400 hover:text-foreground"
                }`}
              >
                All Time
              </button>
            </div>

            <button
              onClick={handleExportCSV}
              className="flex items-center gap-1.5 rounded-xl border border-neutral-800 bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-neutral-200 hover:border-amber-500/40 hover:text-amber-300 transition-colors shadow-sm"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Metric Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="adm-card overflow-hidden rounded-2xl border border-neutral-800/80 bg-neutral-900/70 p-5">
            <span className="text-xs uppercase tracking-wider text-neutral-400">
              Selected Period Sales
            </span>
            <div className="mt-2 font-serif text-3xl font-bold text-neutral-100">
              {formatINR(totalRevenue)}
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              Across {totalOrders} customer orders{refundedTotal > 0 ? ` · after ${formatINR(refundedTotal)} refunded` : ""}
            </p>
          </div>

          <div className="adm-card overflow-hidden rounded-2xl border border-neutral-800/80 bg-neutral-900/70 p-5">
            <span className="text-xs uppercase tracking-wider text-neutral-400">
              Today's Sales
            </span>
            <div className="mt-2 font-serif text-3xl font-bold text-amber-300">
              {formatINR(todayRevenue)}
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              From {todayOrders.length} orders logged today{todayRefunds > 0 ? ` · after ${formatINR(todayRefunds)} refunded` : ""}
            </p>
          </div>

          <div className="adm-card overflow-hidden rounded-2xl border border-neutral-800/80 bg-neutral-900/70 p-5">
            <span className="text-xs uppercase tracking-wider text-neutral-400">
              Average Order Value (AOV)
            </span>
            <div className="mt-2 font-serif text-3xl font-bold text-neutral-100">
              {formatINR(avgOrderValue)}
            </div>
            <p className="mt-1 text-xs text-neutral-500">Per paying customer transaction</p>
          </div>

          <div className="adm-card overflow-hidden rounded-2xl border border-neutral-800/80 bg-neutral-900/70 p-5">
            <span className="text-xs uppercase tracking-wider text-neutral-400">
              Primary Payment Channel
            </span>
            <div className="mt-2 font-serif text-3xl font-bold text-emerald-400">
              UPI
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              {paymentBreakdown.upi} of {totalOrders} orders completed via UPI
            </p>
          </div>
        </div>

        {/* What returns and complaints cost in this period */}
        <div className="adm-panel rounded-2xl border border-neutral-800/80 bg-neutral-900/60 p-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">Returns &amp; complaints in this period</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 px-4 py-3">
              <p className="text-xs text-neutral-400">Refunded to customers</p>
              <p className="mt-1 font-serif text-2xl font-bold text-rose-300">{formatINR(refundedTotal)}</p>
              <p className="text-[11px] text-neutral-500">{refunds.filter((r) => inRange(r.issued_at)).length} credit note(s)</p>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 px-4 py-3">
              <p className="text-xs text-neutral-400">Free replacements (cost at selling price)</p>
              <p className="mt-1 font-serif text-2xl font-bold text-neutral-100">{formatINR(replCost.total)}</p>
              <p className="text-[11px] text-neutral-500">{replCost.count} replacement(s)</p>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 px-4 py-3">
              <p className="text-xs text-neutral-400">Total cost of returns</p>
              <p className="mt-1 font-serif text-2xl font-bold text-neutral-100">{formatINR(refundedTotal + replCost.total)}</p>
              <p className="text-[11px] text-neutral-500">refunds + free replacements</p>
            </div>
          </div>
        </div>

        {/* Daily Sales Bar Chart */}
        <div className="adm-panel rounded-2xl border border-neutral-800/80 bg-neutral-900/60 p-6 backdrop-blur">
          <div className="mb-6 flex items-center justify-between">
            <div>
              <h2 className="font-serif text-lg font-semibold text-neutral-100">
                Daily Sales Trajectory
              </h2>
              <p className="text-xs text-neutral-400">
                Order value per calendar day (received and handed-over orders)
              </p>
            </div>
          </div>

          {chartData.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-xs text-neutral-500">
              No sales data recorded in this period yet.
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
                  <XAxis
                    dataKey="date"
                    stroke="#737373"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#737373"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `₹${v}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#171717",
                      borderColor: "#262626",
                      borderRadius: "12px",
                      color: "#fff",
                      fontSize: "12px",
                    }}
                    formatter={(v: any) => [`₹${Number(v).toLocaleString("en-IN")}`, "Sales"]}
                  />
                  <Bar dataKey="sales" fill="#d39c54" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Top Products Table */}
        <div className="adm-panel rounded-2xl border border-neutral-800/80 bg-neutral-900/60 p-6 backdrop-blur">
          <div className="mb-4 flex items-center gap-2">
            <Award className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="font-serif text-lg font-semibold text-neutral-100">
                Best Selling Delicacies
              </h2>
              <p className="text-xs text-neutral-400">
                Ranked by cumulative revenue and units sold
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-neutral-800 text-[11px] uppercase tracking-wider text-neutral-400">
                <tr>
                  <th className="py-3 px-4">Rank</th>
                  <th className="py-3 px-4">Delicacy</th>
                  <th className="py-3 px-4 text-center">Units Sold</th>
                  <th className="py-3 px-4 text-right">Revenue Generated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/60">
                {topProducts.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-neutral-500">
                      No product sales recorded yet.
                    </td>
                  </tr>
                ) : (
                  topProducts.map((p, idx) => (
                    <tr key={p.name} className="hover:bg-neutral-800/20">
                      <td className="py-3 px-4 font-mono font-bold text-amber-400">
                        #{idx + 1}
                      </td>
                      <td className="py-3 px-4 font-semibold text-neutral-200">{p.name}</td>
                      <td className="py-3 px-4 text-center font-mono text-neutral-300">
                        {p.qty}
                      </td>
                      <td className="py-3 px-4 text-right font-serif font-bold text-amber-300">
                        {formatINR(p.revenue)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
