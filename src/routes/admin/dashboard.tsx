import { useState, useEffect, useMemo } from "react";
import { useGreeting } from "@/hooks/useGreeting";
import { createFileRoute, Link } from "@tanstack/react-router";
import { supabase } from "../../lib/supabase";
import { cacheGet, cacheSet, hasCache, useCachedState } from "../../lib/adminCache";
import { Order, Product } from "../../lib/types";
import { countsAsSale, paymentSummary } from "../../lib/orderFlow";
import { useOrdersRealtime, useProductsRealtime } from "../../hooks/useAdminOrders";
import {
  TrendingUp,
  TrendingDown,
  ShoppingBag,
  Wallet,
  ArrowRight,
  CheckCircle2,
  RefreshCw,
  ChefHat,
  ChevronDown,
} from "lucide-react";
import { WhatsAppButton } from "../../components/admin/WhatsAppButton";
import { toast } from "sonner";
import { CountUp } from "../../components/admin/CountUp";
import { StatCard } from "../../components/admin/StatCard";
import { refreshDailyStock } from "../../lib/dailyStock";
import { DELIVERY_ONLY_MESSAGE, NOT_READY_MESSAGE, canHandOver, isAccepted, isHomeDelivery, kitchenStatusOf } from "../../lib/kitchen";
import { fetchRefundsSince } from "../../lib/returns";
import { refreshStockAlerts } from "../../components/admin/LowStockAlert";

export const Route = createFileRoute("/admin/dashboard")({
  head: () => ({
    meta: [{ title: "Mithara Admin — Dashboard" }],
  }),
  component: AdminDashboardPage,
});

/** YYYY-MM-DD in the viewer's local time (so "today" matches the kitchen's day, not UTC). */
const localKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const formatINR = (n: number) => "₹" + n.toLocaleString("en-IN");

const CATEGORY_LABEL: Record<string, string> = { kunafa: "Kunafa", baklava: "Baklava", gelato: "Gelato" };

type StockLevel = "out" | "low" | "ok" | "untracked";

function stockLevel(p: Product): { level: StockLevel; pct: number } {
  const soldOut =
    p.status === "sold_out" || (p.stock_remaining !== null && p.stock_remaining <= 0);
  if (soldOut) return { level: "out", pct: 0 };
  if (p.daily_stock && p.stock_remaining !== null) {
    const pct = Math.min(100, Math.round((p.stock_remaining / p.daily_stock) * 100));
    return { level: pct <= 25 ? "low" : "ok", pct };
  }
  return { level: "untracked", pct: 100 };
}

function AdminDashboardPage() {
  const [orders, setOrders] = useCachedState<Order[]>("admin:dashboard:orders", []);
  const [products, setProducts] = useCachedState<Product[]>("admin:dashboard:products", []);
  // Refunds paid in the last days (credit notes): they come off the sales figures on the day they were paid.
  const [refunds, setRefunds] = useState<Array<{ total_inr: number; issued_at: string }>>([]);
  // Returning to this page shows the last data straight away and refreshes it quietly.
  const [isLoading, setIsLoading] = useState(() => !hasCache("admin:dashboard:orders"));
  // Which order row is open to show phone, items and payment.
  const [openId, setOpenId] = useState<string | null>(null);

  const fetchData = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      await refreshDailyStock(); // a new day starts with full stock
      // Orders and products are independent — fetch them at the same time.
      const [ordersRes, productsRes, refundRows] = await Promise.all([
        supabase
          .from("orders")
          .select("*, order_items(*)")
          .order("created_at", { ascending: false })
          .limit(200),
        supabase.from("products").select("*").neq("status", "deleted"),
        fetchRefundsSince(new Date(Date.now() - 9 * 86_400_000).toISOString()),
      ]);
      if (ordersRes.error) throw ordersRes.error;
      if (productsRes.error) throw productsRes.error;
      setOrders(ordersRes.data || []);
      setProducts(productsRes.data || []);
      setRefunds(refundRows);
      void refreshStockAlerts();
    } catch (err: any) {
      console.error("Dashboard error:", err);
      if (!silent) toast.error("Failed to load dashboard metrics");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData(hasCache("admin:dashboard:orders"));
  }, []);

  // Live updates + a chime/toast when a new order arrives.
  useOrdersRealtime(() => fetchData(true));
  // Menu edits (stock, availability) from another tab or device also refresh the stock cards.
  useProductsRealtime(() => fetchData(true));

  const todayKey = localKey(new Date());
  // Sales = orders received or handed over (never abandoned online payments or cancelled orders).
  const todayOrders = orders.filter(
    (o) => countsAsSale(o) && localKey(new Date(o.created_at)) === todayKey,
  );
  const todayRefunds = refunds
    .filter((r) => localKey(new Date(r.issued_at)) === todayKey)
    .reduce((sum, r) => sum + r.total_inr, 0);
  const todayRevenue = todayOrders.reduce((sum, o) => sum + (o.total_inr || 0), 0) - todayRefunds;

  // Last 7 days of order value (abandoned and cancelled orders excluded)
  const week = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      return { key: localKey(d), label: d.toLocaleDateString("en-IN", { weekday: "short" }), total: 0 };
    });
    for (const o of orders) {
      if (!countsAsSale(o)) continue;
      const day = days.find((d) => d.key === localKey(new Date(o.created_at)));
      if (day) day.total += o.total_inr || 0;
    }
    for (const r of refunds) {
      const day = days.find((d) => d.key === localKey(new Date(r.issued_at)));
      if (day) day.total = Math.max(0, day.total - r.total_inr);
    }
    return days;
  }, [orders, refunds]);
  const weekMax = Math.max(...week.map((d) => d.total), 1);
  const yesterday = week[5].total;
  const delta = yesterday > 0 ? Math.round(((todayRevenue - yesterday) / yesterday) * 100) : null;

  const actionOrders = orders.filter((o) => o.status === "new");
  const toCollect = actionOrders
    .filter((o) => o.payment_status !== "paid")
    .reduce((sum, o) => sum + (o.total_inr || 0), 0);
  // Kitchen progress of the orders still waiting to be handed over (live: this page refetches on every order change).
  const kitchenCount = (k: "new" | "preparing" | "ready") =>
    actionOrders.filter((o) => kitchenStatusOf(o) === k).length;

  // Only items that need restocking. Hidden / draft items are not a stock problem.
  const urgency: Record<StockLevel, number> = { out: 0, low: 1, ok: 2, untracked: 3 };
  const stockIssues = products
    .filter((p) => p.status === "active" || p.status === "sold_out")
    .filter((p) => {
      const l = stockLevel(p).level;
      return l === "out" || l === "low";
    })
    .sort((a, b) => urgency[stockLevel(a).level] - urgency[stockLevel(b).level]);
  const soldOutCount = stockIssues.filter((p) => stockLevel(p).level === "out").length;

  const ORDER_ROWS = 6;
  const STOCK_ROWS = 6;

  /** Hand over from the dashboard. Unpaid orders are opened on the Orders page to record cash/UPI. */
  const handleHandover = async (order: Order) => {
    if (isHomeDelivery(order)) {
      toast.error(DELIVERY_ONLY_MESSAGE);
      return;
    }
    // Never before the kitchen has marked it ready (the database enforces this too).
    if (!canHandOver(order)) {
      toast.error(NOT_READY_MESSAGE);
      return;
    }
    try {
      const { error } = await supabase
        .from("orders")
        .update({ status: "completed", updated_at: new Date().toISOString() })
        .eq("id", order.id);
      if (error) throw error;
      toast.success(`${order.order_number} handed over`);
      fetchData(true);
    } catch (err: any) {
      toast.error(err.message || "Could not update order");
    }
  };

  const greeting = useGreeting();

  return (
    <div className="adm-stagger space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
          </p>
          <h1 className="mt-1 font-serif text-2xl font-bold tracking-tight text-neutral-100 sm:text-3xl">{greeting}</h1>
        </div>
        <button
          onClick={() => fetchData()}
          disabled={isLoading}
          aria-label="Refresh"
          title="Refresh"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm transition-colors hover:border-[#d39c54] disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Four numbers */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {/* Revenue */}
        <div className="adm-hero relative col-span-2 overflow-hidden rounded-2xl bg-gradient-to-br from-[#2f2952] via-[#282345] to-[#1c1733] p-4 text-white shadow-lg shadow-[#282345]/20 sm:p-5 lg:col-span-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-medium text-white/60">Today's revenue</p>
            {delta !== null && (
              <span
                title="Compared with yesterday"
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  delta >= 0 ? "bg-emerald-400/15 text-emerald-300" : "bg-rose-400/15 text-rose-300"
                }`}
              >
                {delta >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                {delta >= 0 ? "+" : ""}
                {delta}%
              </span>
            )}
          </div>
          <p className="mt-3 font-serif text-3xl font-semibold tracking-tight sm:text-4xl">
            <CountUp value={todayRevenue} prefix="₹" />
          </p>
          {/* Last 7 days, hover a bar for the amount */}
          <div className="mt-4 flex h-8 items-end gap-1" aria-hidden="true">
            {week.map((d, i) => (
              <div
                key={d.key}
                title={`${d.label}: ${formatINR(d.total)}`}
                style={{ height: `${Math.max((d.total / weekMax) * 100, d.total > 0 ? 12 : 6)}%` }}
                className={`flex-1 rounded-sm ${i === 6 ? "bg-[#ebb976]" : "bg-white/20"}`}
              />
            ))}
          </div>
        </div>

        <StatCard icon={ShoppingBag} label="Orders today" value={todayOrders.length} sub={null} tone="indigo" to="/admin/orders" />
        <StatCard icon={Wallet} label="To collect" value={toCollect} prefix="₹" sub={null} tone="gold" to="/admin/orders" />

        {/* Kitchen */}
        <Link
          to="/admin/kitchen"
          className="adm-card col-span-2 block rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5 lg:col-span-1"
        >
          <div className="flex items-center justify-between">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d39c54]/15 text-[#a8691d]">
              <ChefHat className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <ArrowRight className="h-4 w-4 text-muted-foreground/40" aria-hidden="true" />
          </div>
          <p className="mt-3 text-xs font-medium text-muted-foreground sm:mt-4">Kitchen</p>
          {actionOrders.length === 0 ? (
            <p className="mt-1 text-sm font-semibold text-foreground">Nothing cooking</p>
          ) : (
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs font-semibold">
              <span className="rounded-full bg-[#d39c54]/15 px-2 py-0.5 text-[#9a6420]">{kitchenCount("new")} new</span>
              <span className="rounded-full bg-[#282345]/10 px-2 py-0.5 text-[#282345]">{kitchenCount("preparing")} cooking</span>
              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-emerald-700">{kitchenCount("ready")} ready</span>
            </div>
          )}
        </Link>
      </div>

      {/* Orders to hand over */}
      <section className="adm-panel rounded-3xl border border-border bg-card p-4 shadow-sm sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-serif text-xl font-semibold text-foreground">
            Orders to hand over
            {actionOrders.length > 0 && (
              <span className="ml-2 rounded-full bg-[#d39c54]/15 px-2.5 py-0.5 align-middle font-sans text-xs font-bold text-[#9a6420]">
                {actionOrders.length}
              </span>
            )}
          </h2>
          <Link
            to="/admin/orders"
            className="group/link inline-flex items-center gap-1 text-xs font-semibold text-[#a8691d] hover:text-[#8f5a17]"
          >
            View all <ArrowRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover/link:translate-x-1" />
          </Link>
        </div>

        {actionOrders.length === 0 ? (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden="true" />
            No orders waiting
          </p>
        ) : (
          <>
            <ul className="mt-3 divide-y divide-border">
              {actionOrders.slice(0, ORDER_ROWS).map((order) => {
                const pay = paymentSummary(order);
                const open = openId === order.id;
                const cleanPhone = order.customer_phone?.replace(/[^0-9]/g, "");
                const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
                  `Hello ${order.customer_name}, this is Mithara regarding order ${order.order_number}. We have received your order and it is being taken care of.`,
                )}`;
                const actionBtn =
                  "rounded-full bg-[#282345] px-4 py-2 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#1c1733]";
                const quiet = "text-xs font-medium whitespace-nowrap text-muted-foreground";

                return (
                  <li key={order.id} className="py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <button
                        type="button"
                        onClick={() => setOpenId(open ? null : order.id)}
                        aria-expanded={open}
                        className="flex min-w-[9rem] flex-1 items-center gap-2 text-left"
                      >
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
                          aria-hidden="true"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-foreground">
                            <span className="font-mono">{order.order_number}</span>
                            <span className="ml-2 text-xs font-normal text-muted-foreground">
                              {new Date(order.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                            </span>
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">{order.customer_name}</span>
                        </span>
                      </button>

                      <p className="font-serif text-lg font-semibold text-foreground">{formatINR(order.total_inr)}</p>

                      <div className="ml-auto flex items-center gap-2">
                        {isHomeDelivery(order) ? (
                          <span className={quiet}>
                            {order.kitchen_status !== "ready"
                              ? "Kitchen"
                              : order.out_for_delivery_by
                                ? "On the road"
                                : "Waiting for rider"}
                          </span>
                        ) : !canHandOver(order) ? (
                          <span className={quiet}>
                            {order.kitchen_status === "preparing" ? "Cooking" : isAccepted(order) ? "Accepted" : "Kitchen"}
                          </span>
                        ) : order.payment_status === "paid" ? (
                          <button onClick={() => handleHandover(order)} className={actionBtn}>
                            Hand over
                          </button>
                        ) : (
                          <Link to="/admin/orders" className={actionBtn}>
                            Collect &amp; hand over
                          </Link>
                        )}
                      </div>
                    </div>

                    {open && (
                      <div className="mt-3 flex flex-wrap items-start justify-between gap-3 rounded-xl bg-background px-3 py-3 text-xs">
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm font-medium text-foreground">
                            {order.customer_name}
                            {order.customer_phone && (
                              <a href={`tel:${order.customer_phone}`} className="ml-2 font-normal text-muted-foreground hover:underline">
                                {order.customer_phone}
                              </a>
                            )}
                          </p>
                          <p className="text-muted-foreground">
                            {order.order_items
                              ?.map((i) => `${i.name}${i.variant ? ` (${i.variant})` : ""} × ${i.qty}`)
                              .join(", ") || "No items recorded"}
                          </p>
                          <p className={`font-semibold ${pay.tone === "paid" ? "text-emerald-600" : "text-muted-foreground"}`}>
                            {pay.label}
                            <span className="font-normal text-muted-foreground"> · {String(order.delivery_type ?? "").replace(/_/g, " ")}</span>
                          </p>
                        </div>
                        <WhatsAppButton href={waUrl} label="Message customer on WhatsApp" />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {actionOrders.length > ORDER_ROWS && (
              <Link to="/admin/orders" className="mt-3 inline-block text-xs font-semibold text-[#a8691d] hover:text-[#8f5a17]">
                + {actionOrders.length - ORDER_ROWS} more
              </Link>
            )}
          </>
        )}
      </section>

      {/* Stock: only what needs restocking */}
      <section className="adm-panel rounded-3xl border border-border bg-card p-4 shadow-sm sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-serif text-xl font-semibold text-foreground">
            Restock
            {stockIssues.length > 0 && (
              <span
                className={`ml-2 rounded-full px-2.5 py-0.5 align-middle font-sans text-xs font-bold ${
                  soldOutCount > 0 ? "bg-rose-500/10 text-rose-600" : "bg-secondary text-muted-foreground"
                }`}
              >
                {stockIssues.length}
              </span>
            )}
          </h2>
          <Link
            to="/admin/menu"
            className="group/link inline-flex items-center gap-1 text-xs font-semibold text-[#a8691d] hover:text-[#8f5a17]"
          >
            Menu <ArrowRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover/link:translate-x-1" />
          </Link>
        </div>

        {stockIssues.length === 0 ? (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden="true" />
            All items in stock
          </p>
        ) : (
          <>
            <ul className="mt-3 divide-y divide-border">
              {stockIssues.slice(0, STOCK_ROWS).map((p) => {
                const { level } = stockLevel(p);
                const out = level === "out";
                return (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                    <Link to="/admin/menu" className="min-w-0">
                      <span className="block truncate text-sm font-medium text-foreground">{p.name}</span>
                      <span className="block text-[11px] text-muted-foreground">{CATEGORY_LABEL[p.category] ?? p.category}</span>
                    </Link>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${
                        out ? "bg-rose-500/10 text-rose-600" : "bg-secondary text-muted-foreground"
                      }`}
                    >
                      {out ? "Sold out" : `${p.stock_remaining} of ${p.daily_stock} left`}
                    </span>
                  </li>
                );
              })}
            </ul>
            {stockIssues.length > STOCK_ROWS && (
              <Link to="/admin/menu" className="mt-3 inline-block text-xs font-semibold text-[#a8691d] hover:text-[#8f5a17]">
                + {stockIssues.length - STOCK_ROWS} more
              </Link>
            )}
          </>
        )}
      </section>
    </div>
  );
}
