import { priceRange } from "../../components/admin/CardPrice";
import { useState, useEffect, useMemo } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { supabase } from "../../lib/supabase";
import { cacheGet, cacheSet, hasCache, useCachedState } from "../../lib/adminCache";
import { Order, Product, ProductVariant } from "../../lib/types";
import { productStockOf } from "../../lib/variantStock";
import { completedLabel, countsAsSale, paymentSummary } from "../../lib/orderFlow";
import { useOrdersRealtime, useProductsRealtime } from "../../hooks/useAdminOrders";
import { CheckCircle2, ChevronDown, ChefHat, IndianRupee, ShoppingBag, Wallet, TrendingUp, Truck, Crown, UtensilsCrossed, ClipboardList } from "lucide-react";

import { WhatsAppButton } from "../../components/admin/WhatsAppButton";
import { toast } from "sonner";
import { StatCard } from "../../components/admin/StatCard";
import { refreshDailyStock } from "../../lib/dailyStock";
import { DELIVERY_ONLY_MESSAGE, NOT_READY_MESSAGE, canHandOver, isAccepted, isHomeDelivery, kitchenStatusOf } from "../../lib/kitchen";
import { fetchRefundsSince } from "../../lib/returns";
import { PageHeader, Panel, RefreshButton, StatusChip, type Tone } from "../../components/admin/ui";
import { refreshStockAlerts } from "../../components/admin/LowStockAlert";
import { useGreeting } from "../../hooks/useGreeting";
import { useAuth } from "../../lib/auth";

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

/** Short money for chart axes: ₹850, ₹2.4k, ₹1.2L. */
const compactINR = (n: number) =>
  n >= 100_000
    ? `₹${(n / 100_000).toFixed(1).replace(/\.0$/, "")}L`
    : n >= 1_000
      ? `₹${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`
      : `₹${Math.round(n)}`;

/** One plain-words status for the Recent orders list. */
function orderChip(o: Order): { tone: Tone; label: string } {
  if (o.status === "completed") return { tone: "done", label: completedLabel(o.delivery_type) };
  if (o.status === "cancelled") return { tone: "neutral", label: "Cancelled" };
  const k = kitchenStatusOf(o);
  if (k === "ready") return { tone: "done", label: "Ready" };
  if (k === "preparing") return { tone: "progress", label: "Preparing" };
  return { tone: "attention", label: "New" };
}

const itemsLine = (o: Order) =>
  o.order_items?.map((i) => `${i.name}${i.variant ? ` (${i.variant})` : ""} × ${i.qty}`).join(", ") || "No items recorded";

/** Time for today's orders, "5 Dec, 4:10 pm" for older ones. */
const whenLabel = (iso: string) => {
  const d = new Date(iso);
  const t = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return localKey(d) === localKey(new Date()) ? t : `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, ${t}`;
};

const CATEGORY_LABEL: Record<string, string> = { kunafa: "Kunafa", baklava: "Baklava", gelato: "Gelato" };

type StockLevel = "out" | "low" | "ok" | "untracked";

/** Daily stock is kept per pack size, so an item is "low" when any of its limited sizes is, and "out" when all are. */

function stockLevel(p: Product, variants: ProductVariant[]): { level: StockLevel; pct: number; text: string } {
  const st = productStockOf(p, variants);
  if (p.status === "sold_out" || st.level === "out") return { level: "out", pct: 0, text: "Sold out" };
  if (st.level === "unlimited") return { level: "untracked", pct: 100, text: "In stock" };
  // The size that needs attention first: one that has sold out, otherwise the one with the least left.
  const worst = [...st.sizes].sort((a, b) => Number(b.level === "out") - Number(a.level === "out") || a.pct - b.pct)[0];
  const where = st.sizes.length > 1 && worst.label ? ` · ${worst.label}` : "";
  const text = worst.level === "out" ? `${worst.label || "Sold"} sold out` : `${worst.left} left${where}`;
  return { level: st.level === "low" ? "low" : "ok", pct: worst.pct, text };
}

function AdminDashboardPage() {
  const greeting = useGreeting();
  const { displayName } = useAuth();
  // "Good evening, Dipesh": first name only; just the greeting when no name is set.
  const firstName = displayName?.trim().split(/\s+/)[0];
  const [orders, setOrders] = useCachedState<Order[]>("admin:dashboard:orders", []);
  const [products, setProducts] = useCachedState<Product[]>("admin:dashboard:products", []);
  const [variants, setVariants] = useCachedState<ProductVariant[]>("admin:dashboard:variants", []);
  // Refunds paid in the last days (credit notes): they come off the sales figures on the day they were paid.
  const [refunds, setRefunds] = useState<Array<{ total_inr: number; issued_at: string }>>([]);
  // Returning to this page shows the last data straight away and refreshes it quietly.
  const [isLoading, setIsLoading] = useState(() => !hasCache("admin:dashboard:orders"));
  // Which order row is open to show phone, items and payment.
  const [openId, setOpenId] = useState<string | null>(null);

  const fetchData = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      // Everything is fetched at the same time. Orders and refunds don't depend on the daily stock reset, so they
      // start straight away; products and pack-size stock wait for the reset (a new day starts with full stock)
      // and then both load together. This used to be four steps one after the other.
      const resetDone = refreshDailyStock();
      const ordersP = supabase.from("orders").select("*, order_items(*)").order("created_at", { ascending: false }).limit(200);
      const refundsP = fetchRefundsSince(new Date(Date.now() - 9 * 86_400_000).toISOString());
      const stockP = resetDone.then(async () => {
        const [productsRes, variantsRes] = await Promise.all([
          supabase.from("products").select("*").neq("status", "deleted"),
          // Each pack size's own stock (database update 040). Without the update the item's own numbers are used.
          (async () => {
            const cols = "id, product_id, category, item_name, variant_id, label, is_available, sort_order";
            let vr = await supabase.from("product_variants").select(`${cols}, daily_stock, stock_remaining, stock_reset_at, low_stock_alert_at`);
            if (vr.error) vr = await supabase.from("product_variants").select(cols);
            return vr;
          })(),
        ]);
        return { productsRes, variantsRes };
      });
      const [ordersRes, { productsRes, variantsRes }, refundRows] = await Promise.all([ordersP, stockP, refundsP]);
      if (ordersRes.error) throw ordersRes.error;
      if (productsRes.error) throw productsRes.error;
      setOrders(ordersRes.data || []);
      setProducts(productsRes.data || []);
      setVariants((variantsRes.data ?? []) as unknown as ProductVariant[]);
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

  // Most ordered items over the same 7 days as the chart (cancelled and abandoned orders excluded).
  const topItems = useMemo(() => {
    const sold = new Map<string, number>();
    for (const o of orders) {
      if (!countsAsSale(o) || localKey(new Date(o.created_at)) < week[0].key) continue;
      for (const it of o.order_items ?? []) sold.set(it.name, (sold.get(it.name) ?? 0) + it.qty);
    }
    return [...sold.entries()]
      .map(([name, qty]) => ({ name, qty }))
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);
  }, [orders, week]);
  const ordersYesterday = orders.filter((o) => countsAsSale(o) && localKey(new Date(o.created_at)) === week[5].key).length;
  const pickupCount = todayOrders.filter((o) => !isHomeDelivery(o)).length;
  const deliveryCount = todayOrders.length - pickupCount;
  const recentOrders = orders.filter((o) => o.status !== "pending_payment").slice(0, 8);

  const actionOrders = orders.filter((o) => o.status === "new");
  const unpaidOrders = actionOrders.filter((o) => o.payment_status !== "paid");
  const toCollect = unpaidOrders.reduce((sum, o) => sum + (o.total_inr || 0), 0);
  // Kitchen progress of the orders still waiting to be handed over (live: this page refetches on every order change).
  const kitchenCount = (k: "new" | "preparing" | "ready") =>
    actionOrders.filter((o) => kitchenStatusOf(o) === k).length;

  // Only items that need restocking. Hidden / draft items are not a stock problem.
  const urgency: Record<StockLevel, number> = { out: 0, low: 1, ok: 2, untracked: 3 };
  const stockIssues = products
    .filter((p) => p.status === "active" || p.status === "sold_out")
    .filter((p) => {
      const l = stockLevel(p, variants).level;
      return l === "out" || l === "low";
    })
    .sort((a, b) => urgency[stockLevel(a, variants).level] - urgency[stockLevel(b, variants).level]);
  const soldOutCount = stockIssues.filter((p) => stockLevel(p, variants).level === "out").length;
  // Short menu list: what needs restocking first, then everything else that is on sale.
  const menuList = products
    .filter((p) => p.status === "active" || p.status === "sold_out")
    .sort((a, b) => urgency[stockLevel(a, variants).level] - urgency[stockLevel(b, variants).level] || a.sort_order - b.sort_order);
  const MENU_ROWS = 7;

  const ORDER_ROWS = 6;
  const STOCK_ROWS = 6;

  /** Mark a pickup order as collected from the dashboard. Unpaid orders are opened on the Orders page to record cash/UPI. */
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
      toast.success(`${order.order_number} collected`);
      fetchData(true);
    } catch (err: any) {
      toast.error(err.message || "Could not update order");
    }
  };

  const weekTotal = week.reduce((sum, d) => sum + d.total, 0);
  const todayLabel = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
  const typesTotal = pickupCount + deliveryCount;
  const pct = (n: number) => (typesTotal > 0 ? Math.round((n / typesTotal) * 100) : 0);
  const DONUT = 2 * Math.PI * 40;
  const pickupArc = typesTotal > 0 ? (pickupCount / typesTotal) * DONUT : 0;
  const viewAllLink = "text-xs font-semibold text-[#282345] hover:underline";

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader title={firstName ? `${greeting}, ${firstName}` : greeting} subtitle={todayLabel}>
        <RefreshButton onClick={() => fetchData()} loading={isLoading} />
      </PageHeader>

      {/* The four numbers to look at first */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        <StatCard
          rich
          icon={ChefHat}
          label="Active orders"
          value={actionOrders.length}
          sub={
            actionOrders.length === 0
              ? "Nothing waiting right now"
              : `${kitchenCount("new")} new, ${kitchenCount("preparing")} preparing, ${kitchenCount("ready")} ready`
          }
          to="/admin/kitchen"
        />
        <StatCard
          rich
          featured
          icon={IndianRupee}
          label="Today's revenue"
          to="/admin/revenue"
          value={todayRevenue}
          prefix="₹"
          sub={
            delta !== null ? (
              <span className={`font-medium ${delta >= 0 ? "text-[#8ee8b2]" : "text-[#ffb3c1]"}`}>
                {delta >= 0 ? "Up " : "Down "}
                {Math.abs(delta)}% from yesterday
              </span>
            ) : (
              "No sales yesterday to compare"
            )
          }
        />
        <StatCard
          rich
          icon={ShoppingBag}
          label="Orders today"
          value={todayOrders.length}
          sub={ordersYesterday > 0 ? `${ordersYesterday} yesterday` : "No orders yesterday"}
          to="/admin/orders"
        />
        <StatCard
          rich
          icon={Wallet}
          label="Payment pending"
          value={toCollect}
          prefix="₹"
          sub={unpaidOrders.length === 0 ? "Every active order is paid" : `${unpaidOrders.length} ${unpaidOrders.length === 1 ? "order" : "orders"} not paid yet`}
          to="/admin/orders"
        />
      </div>

      {/* Money over the week, and pickup vs delivery today */}
      <div className="grid gap-4 sm:gap-5 lg:grid-cols-12">
        <Panel
          icon={TrendingUp}
          title="Revenue this week"
          subtitle={`${formatINR(weekTotal)} in the last 7 days`}
          className="h-full lg:col-span-7"
        >
          <div className="flex h-56 gap-3">
            <div className="flex flex-col justify-between pb-6 text-xs text-muted-foreground tabular-nums" aria-hidden="true">
              <span>{compactINR(weekMax)}</span>
              <span>{compactINR(weekMax / 2)}</span>
              <span>₹0</span>
            </div>
            <div className="relative flex min-w-0 flex-1 gap-2 sm:gap-4">
              <div className="pointer-events-none absolute inset-x-0 top-2 bottom-6 flex flex-col justify-between" aria-hidden="true">
                <div className="border-t border-dashed border-border" />
                <div className="border-t border-dashed border-border" />
                <div className="border-t border-border" />
              </div>
              {week.map((d, i) => {
                const today = i === week.length - 1;
                const barPct = Math.max((d.total / weekMax) * 100, d.total > 0 ? 3 : 0);
                return (
                  <div key={d.key} className="relative flex h-full min-w-0 flex-1 flex-col">
                    <div className="flex flex-1 items-end justify-center pt-2">
                      <div
                        title={`${d.label}: ${formatINR(d.total)}`}
                        style={{ height: `${barPct}%` }}
                        className={`w-full max-w-12 rounded-t-md ${today ? "bg-[#282345]" : "bg-[#282345]/10"}`}
                      />
                    </div>
                    <span
                      className={`flex h-6 items-center justify-center text-xs ${today ? "font-semibold text-foreground" : "text-muted-foreground"}`}
                    >
                      {today ? "Today" : d.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </Panel>

        <Panel
          icon={Truck}
          title="Pickup or delivery"
          className="h-full lg:col-span-5"
        >
          <div className="flex h-full flex-col items-center justify-center gap-6 sm:flex-row sm:gap-8">
            <div className="relative h-40 w-40 shrink-0">
              <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden="true">
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  fill="none"
                  strokeWidth="14"
                  className={typesTotal > 0 ? "stroke-[#282345]/20" : "stroke-secondary"}
                />
                {pickupArc > 0 && (
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    fill="none"
                    strokeWidth="14"
                    strokeDasharray={`${pickupArc} ${DONUT}`}
                    className="stroke-[#282345]"
                    strokeLinecap="butt"
                  />
                )}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-3xl font-bold text-foreground tabular-nums">{typesTotal}</span>
                <span className="text-sm text-muted-foreground">{typesTotal === 1 ? "order" : "orders"}</span>
              </div>
            </div>
            <ul className="w-full max-w-[17rem] divide-y divide-border">
              {[
                { label: "Pickup", n: pickupCount, dot: "bg-[#282345]" },
                { label: "Delivery", n: deliveryCount, dot: "bg-[#282345]/20" },
              ].map((r) => (
                <li key={r.label} className="flex items-center justify-between gap-6 py-2.5 text-sm">
                  <span className="flex items-center gap-2.5 font-semibold text-foreground">
                    <span className={`h-2.5 w-2.5 rounded-full ${r.dot}`} aria-hidden="true" />
                    {r.label}
                  </span>
                  <span className="tabular-nums">
                    <span className="font-semibold text-foreground">{r.n}</span>
                    <span className="ml-3 text-xs text-muted-foreground">{pct(r.n)}%</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      </div>

      {/* Act on orders, what sells, what is on the menu */}
      <div className="grid gap-4 sm:gap-5 lg:grid-cols-12">
        <Panel
          icon={ShoppingBag}
          title="Orders to deliver or collect"
          badge={actionOrders.length > 0 ? <StatusChip tone="attention">{actionOrders.length}</StatusChip> : null}
          action={{ to: "/admin/orders", label: "View all" }}
          className="h-full lg:col-span-6 xl:col-span-4"
        >
          {actionOrders.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden="true" />
              No orders waiting
            </p>
          ) : (
            <>
              <ul className="-mt-2 divide-y divide-border">
                {actionOrders.slice(0, ORDER_ROWS).map((order) => {
                  const pay = paymentSummary(order);
                  const open = openId === order.id;
                  const cleanPhone = order.customer_phone?.replace(/[^0-9]/g, "");
                  const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
                    `Hello ${order.customer_name}, this is Mithara regarding order ${order.order_number}. We have received your order and it is being taken care of.`,
                  )}`;
                  const actionBtn =
                    "rounded-full bg-[#282345] px-4 py-2 text-xs font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#1c1733]";
                  const quiet = "inline-flex items-center rounded-full bg-[#d39c54]/20 px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-[#8f5a17]";
                  const quietDone = "inline-flex items-center rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-emerald-700";

                  return (
                    <li key={order.id} className="py-3">
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
                        <button
                          type="button"
                          onClick={() => setOpenId(open ? null : order.id)}
                          aria-expanded={open}
                          className="flex min-w-0 items-center gap-2 text-left"
                        >
                          <ChevronDown
                            className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
                            aria-hidden="true"
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-foreground">
                              <span>{order.order_number}</span>
                              <span className="ml-2 text-xs font-normal text-muted-foreground">
                                {new Date(order.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                              </span>
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">{order.customer_name}</span>
                          </span>
                        </button>

                        <div className="flex flex-col items-end gap-1.5">
                        <p className="rounded-full bg-secondary px-3 py-1 text-sm font-semibold text-foreground tabular-nums">
                          {formatINR(order.total_inr)}
                        </p>

                        <div className="flex items-center justify-end gap-2">
                          {isHomeDelivery(order) ? (
                            <span className={order.kitchen_status === "ready" && order.out_for_delivery_by ? quietDone : quiet}>
                              {order.kitchen_status !== "ready"
                                ? "Kitchen"
                                : order.out_for_delivery_by
                                  ? "On the road"
                                  : "Waiting for rider"}
                            </span>
                          ) : !canHandOver(order) ? (
                            <span className={isAccepted(order) && order.kitchen_status !== "preparing" ? quietDone : quiet}>
                              {order.kitchen_status === "preparing" ? "Preparing" : isAccepted(order) ? "Accepted" : "Kitchen"}
                            </span>
                          ) : order.payment_status === "paid" ? (
                            <button onClick={() => handleHandover(order)} className={actionBtn}>
                              Mark collected
                            </button>
                          ) : (
                            <Link to="/admin/orders" className={actionBtn}>
                              Take payment
                            </Link>
                          )}
                        </div>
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
                <Link to="/admin/orders" className={`mt-3 inline-block ${viewAllLink}`}>
                  + {actionOrders.length - ORDER_ROWS} more
                </Link>
              )}
            </>
          )}
        </Panel>

        <Panel
          icon={Crown}
          title="Top selling items"
          subtitle="Last 7 days"
          className="h-full lg:col-span-6 xl:col-span-4"
        >
          {topItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sales in the last 7 days yet</p>
          ) : (
            <ul className="space-y-4">
              {topItems.map((it, i) => (
                <li key={it.name}>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-foreground tabular-nums">{i + 1}</span>
                      <span className="truncate text-sm font-semibold text-foreground">{it.name}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      <span className="font-semibold text-foreground">{it.qty}</span> sold
                    </span>
                  </div>
                  <div className="mt-1.5 ml-10 h-1.5 rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-[#282345]"
                      style={{ width: `${(it.qty / topItems[0].qty) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          icon={UtensilsCrossed}
          title="Menu"
          badge={
            stockIssues.length > 0 ? (
              <StatusChip tone={soldOutCount > 0 ? "problem" : "neutral"}>{stockIssues.length} to restock</StatusChip>
            ) : null
          }
          action={{ to: "/admin/menu", label: "Manage" }}
          className="h-full lg:col-span-12 xl:col-span-4"
        >
          {menuList.length === 0 ? (
            <p className="text-sm text-muted-foreground">No items on the menu yet</p>
          ) : (
            <>
              <ul className="-mt-2 divide-y divide-border">
                {menuList.slice(0, MENU_ROWS).map((p) => {
                  const { level, text } = stockLevel(p, variants);
                  return (
                    <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                      <Link to="/admin/menu" className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-foreground">{p.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {CATEGORY_LABEL[p.category] ?? p.category}
                          {p.price_label ? ` · ${priceRange(p.price_label)}` : ""}
                        </span>
                      </Link>
                      {level === "out" ? (
                        <StatusChip tone="problem">Sold out</StatusChip>
                      ) : level === "low" ? (
                        <StatusChip tone="attention">{text}</StatusChip>
                      ) : (
                        <StatusChip tone="done">{level === "ok" ? text : "In stock"}</StatusChip>
                      )}
                    </li>
                  );
                })}
              </ul>
              {menuList.length > MENU_ROWS && (
                <Link to="/admin/menu" className={`mt-3 inline-block ${viewAllLink}`}>
                  + {menuList.length - MENU_ROWS} more items
                </Link>
              )}
            </>
          )}
        </Panel>
      </div>

      {/* Latest orders, newest first */}
      <Panel icon={ClipboardList} title="Recent orders" action={{ to: "/admin/orders", label: "View all" }}>
        {recentOrders.length === 0 ? (
          <p className="text-sm text-muted-foreground">No orders yet</p>
        ) : (
          <>
            <div className="hidden grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,2fr)_5.5rem_8rem_6rem_7.5rem] gap-x-4 border-b border-border pb-2 text-xs font-medium text-muted-foreground xl:grid">
              <span>Order</span>
              <span>Customer</span>
              <span>Items</span>
              <span>Type</span>
              <span>Placed</span>
              <span className="text-right">Total</span>
              <span>Status</span>
            </div>
            <ul className="divide-y divide-border">
              {recentOrders.map((o) => {
                const chip = orderChip(o);
                return (
                  <li key={o.id} className="py-3">
                    {/* Wide screens: one table row */}
                    <div className="hidden grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,2fr)_5.5rem_8rem_6rem_7.5rem] items-center gap-x-4 text-sm xl:grid">
                      <span className="font-mono text-xs font-semibold text-foreground">{o.order_number}</span>
                      <span className="truncate text-foreground">{o.customer_name}</span>
                      <span className="truncate text-muted-foreground">{itemsLine(o)}</span>
                      <span className="text-muted-foreground">{isHomeDelivery(o) ? "Delivery" : "Pickup"}</span>
                      <span className="text-muted-foreground tabular-nums">{whenLabel(o.created_at)}</span>
                      <span className="text-right font-semibold text-foreground tabular-nums">{formatINR(o.total_inr)}</span>
                      <span>
                        <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
                      </span>
                    </div>
                    {/* Phones and tablets: a small card */}
                    <div className="space-y-1 xl:hidden">
                      <div className="flex items-center justify-between gap-3">
                        <span className="min-w-0 truncate text-sm font-semibold text-foreground">
                          <span className="font-mono text-xs">{o.order_number}</span>
                          <span className="ml-2 font-normal text-muted-foreground">{o.customer_name}</span>
                        </span>
                        <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{itemsLine(o)}</p>
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>
                          {isHomeDelivery(o) ? "Delivery" : "Pickup"}, {whenLabel(o.created_at)}
                        </span>
                        <span className="text-sm font-semibold text-foreground tabular-nums">{formatINR(o.total_inr)}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Panel>
    </div>
  );
}
