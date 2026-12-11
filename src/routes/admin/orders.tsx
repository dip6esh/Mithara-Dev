import { useState, useEffect, useMemo, useRef, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { supabase } from "../../lib/supabase";
import { cacheGet, cacheSet, hasCache, useCachedState } from "../../lib/adminCache";
import { fetchInvoiceMap, invoiceHref, issueMissingInvoices, type InvoiceSummary } from "../../lib/invoice";
import { Order, OrderStatus, DeliveryType, PaidVia } from "../../lib/types";
import { DELIVERY_ONLY_MESSAGE, NOT_READY_MESSAGE, canHandOver, isHomeDelivery, isOnTheRoad, isReadyForDispatch, isWaitingToLeave, itemProgress, readyLabel, etaLabel, isDelayed } from "../../lib/kitchen";
import { TONE } from "../../lib/adminTones";
import { PAID_VIA_LABEL, PAYMENT_TONE_CLASS, SOURCE_LABEL, STATUS_LABEL, completedLabel, paymentSummary } from "../../lib/orderFlow";
import { useOrdersRealtime } from "../../hooks/useAdminOrders";
import { useNow } from "../../hooks/useNow";
import {
  Search,
  Filter,
  ShoppingBag,
  MessageSquare,
  CheckCircle2,
  Clock,
  Truck,
  XCircle,
  Eye,
  Plus,
  Phone,
  MapPin,
  FileText,
  DollarSign,
  AlertCircle,
  X,
  PackageCheck,
  Receipt,
} from "lucide-react";
import { WhatsAppButton } from "../../components/admin/WhatsAppButton";
import { StaffOrderDialog } from "../../components/admin/StaffOrderDialog";
import { btn, IconTile, MODAL_BODY, MODAL_CARD, ModalHeader, PageHeader, RefreshButton, StatusChip } from "../../components/admin/ui";
import { toast } from "sonner";
import { ModalBackdrop } from "../../components/ModalBackdrop";
import { ConfirmDialog } from "../../components/admin/ConfirmDialog";
import { TabPills } from "../../components/admin/TabPills";
import { Tip } from "../../components/admin/Tip";
import { fetchRiderAccounts, fetchRiderHeldMap, type RiderAccount } from "../../lib/cashSettlement";
import { SettleDialog } from "../../components/admin/CashSettleSection";
import { OrderProgress } from "../../components/admin/OrderProgress";
import { describeAction, type PendingAction } from "../../lib/orderActions";
import {
  CANCEL_REASON_LABEL,
  REFUND_METHOD_LABEL,
  cancelledPaymentChip,
  fetchCancellationMap,
  type Cancellation,
} from "../../lib/cancellations";
import { CancelOrderDialog, PayRefundDialog } from "../../components/admin/CancelDialogs";
import { useAuth } from "../../lib/auth";
import { canAccess, canReverseOrders } from "../../lib/roles";
import { withSortedItems } from "../../lib/orderItems";
import { OrderReturnsPanel } from "../../components/admin/OrderReturnsPanel";
import { ExchangeFinishDialog } from "../../components/admin/ExchangeFinishDialog";
import {
  OUTCOME_CLASS,
  RETURN_BADGE_CLASS,
  fetchExchangeCaseForOrder,
  fetchReturnSummaries,
  outcomeSentence,
  afterSaleStatusOf,
  returnBadgesOf,
  returnOutcomeOf,
  type OrderReturnSummary,
  type ReturnCase,
} from "../../lib/returns";

/** The note a customer typed at checkout. Manual orders keep their item text in `notes`, so ignore a note that just repeats an item. */
function customerNote(o: Order): string | null {
  const n = o.notes?.trim();
  if (!n) return null;
  return o.order_items?.some((i) => i.name.trim() === n) ? null : n;
}

export const Route = createFileRoute("/admin/orders")({
  // ?tab=... picks which list is shown. The pills at the top of this page (Received / Ready / ...) and the "order ready"
  // toast both link here, so the list always matches the address bar and the browser's Back button.
  validateSearch: (search: Record<string, unknown>): { tab?: OrdersTab } => ({
    tab: ORDERS_TABS.includes(search.tab as OrdersTab) ? (search.tab as OrdersTab) : undefined,
  }),
  head: () => ({
    meta: [{ title: "Mithara Admin — Orders" }],
  }),
  component: AdminOrdersPage,
});

const ORDERS_TABS = ["new", "ready", "road", "completed", "cancelled", "pending_payment", "all"] as const;
type OrdersTab = (typeof ORDERS_TABS)[number];

const STATUS_TABS: { label: string; value: OrdersTab }[] = [
  { label: "Received", value: "new" },
  { label: "Ready", value: "ready" },
  { label: "On the road", value: "road" },
  { label: "Completed", value: "completed" },
  { label: "Cancelled", value: "cancelled" },
  { label: "Unpaid", value: "pending_payment" },
  { label: "All", value: "all" },
];

const STATUS_BADGE: Record<OrderStatus, string> = {
  pending_payment: TONE.muted,
  new: TONE.neutral,
  completed: TONE.success,
  cancelled: TONE.danger,
};

/** Small badge marking orders taken through the demo payment module. */
function DemoBadge() {
  return (
    <span className="inline-flex items-center rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
      Demo
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Orders table cells (Fulfilment, Prep time, Items, Kitchen notes, Payment mode, Items prepared).
 * Everything here is read from fields already on the order, so it needs no extra queries.
 * ---------------------------------------------------------------------------------------------- */

const fmtClock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });

/** A card in the order details popup: a small title, then its content. */
function DetailCard({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

/** One "label ... value" line inside a DetailCard. */
function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right text-foreground">{children}</span>
    </div>
  );
}

const fmtMins = (m: number) => {
  const x = Math.max(0, Math.round(m));
  return x < 60 ? `${x} min` : `${Math.floor(x / 60)}h ${x % 60}m`;
};

type TimingTone = "ok" | "warn" | "late" | "muted";
const TIMING_CLASS: Record<TimingTone, string> = {
  ok: "text-emerald-300",
  warn: "text-neutral-200",
  late: "font-semibold text-rose-300",
  muted: "text-neutral-400",
};

type TimingLine = { text: string; tone: TimingTone };

/**
 * Food status: ONE plain word for where an order is, used by the table row and the details panel so they never
 * disagree. Not accepted · Accepted · Preparing · Ready · On the road · Delivered / Collected · Cancelled · Waiting for payment.
 * A not-yet-accepted order also shows how long it has been waiting, turning red after 15 minutes.
 */
function foodStatusOf(o: Order, now: number): { label: string; className: string } {
  if (o.status === "cancelled") return { label: "Cancelled", className: STATUS_BADGE.cancelled };
  if (o.status === "completed") return { label: completedLabel(o.delivery_type), className: STATUS_BADGE.completed };
  if (o.status === "pending_payment") return { label: "Waiting for payment", className: STATUS_BADGE.pending_payment };
  if (isOnTheRoad(o)) return { label: "On the road", className: TONE.neutral };
  if (isReadyForDispatch(o)) return { label: readyLabel(o), className: TONE.success };
  if (o.kitchen_status === "preparing") return { label: "Preparing", className: TONE.neutral };
  if (o.accepted_at) return { label: "Accepted", className: TONE.neutral };
  // Older databases (before migration 027) have no accepted_at column at all: keep the plain old wording.
  if (!("accepted_at" in o)) return { label: STATUS_LABEL.new, className: STATUS_BADGE.new };
  const waited = Math.max(1, Math.ceil((now - new Date(o.created_at).getTime()) / 60000));
  return {
    label: `Not accepted · ${fmtMins(waited)}`,
    className: waited >= 15 ? TONE.danger : "bg-amber-500/15 text-amber-300 border border-amber-500/30",
  };
}

/**
 * The headline word for an order in the table and the order window. Same as the food status, except when the order
 * was already delivered and then returned, replaced, exchanged or cancelled: then it says so ("Delivered · replaced",
 * "Returned · refunded", "Cancelled after delivery"), so a delivered order never looks like a clean one.
 */
function headlineStatusOf(
  o: Order,
  now: number,
  summary: OrderReturnSummary | undefined,
  cancel: Cancellation | undefined,
): { label: string; className: string; fromMoney: boolean } {
  const food = foodStatusOf(o, now);
  if (o.status === "cancelled" && cancel?.was_delivered) {
    return { label: "Cancelled after delivery", className: food.className, fromMoney: false };
  }
  const after = afterSaleStatusOf(o, summary);
  if (after) return after;
  return { ...food, fromMoney: false };
}

/** The kitchen's preparation timing as one or two short lines (empty when nothing applies). */
function prepTimingOf(o: Order, now: number): TimingLine[] {
  if (o.status === "completed") {
    return o.ready_at ? [{ text: `Ready at ${fmtClock(o.ready_at)}`, tone: "muted" }] : [];
  }
  if (o.status !== "new") return [];

  if (isReadyForDispatch(o)) {
    return [{ text: o.ready_at ? `Ready since ${fmtClock(o.ready_at)}` : "Ready", tone: "ok" }];
  }
  // Not accepted yet: there is no preparation time, so this column stays empty. (How long the order has been
  // waiting is shown in the Food status badge.) Older databases without accepted_at also say nothing here.
  if ("accepted_at" in o && !o.accepted_at && o.kitchen_status !== "preparing") return [];
  if (o.ready_by) {
    const left = (new Date(o.ready_by).getTime() - now) / 60000;
    if (left > 0) {
      return [
        { text: `Ready by ${fmtClock(o.ready_by)}`, tone: "warn" },
        { text: `${fmtMins(Math.max(1, Math.ceil(left)))} left`, tone: "muted" },
      ];
    }
    return [
      { text: `Was due ${fmtClock(o.ready_by)}`, tone: "muted" },
      { text: `Delayed by ${fmtMins(Math.max(1, Math.ceil(-left)))}`, tone: "late" },
    ];
  }
  return [];
}

/** "Prep time" column, ONE line: "12 min left", "Late 5 min", "Ready since 3:10". The exact times are in the hover text. */
function PrepTimeCell({ order, now }: { order: Order; now: number }) {
  const lines = prepTimingOf(order, now);
  if (lines.length === 0) return <span className="text-neutral-600">—</span>;
  const last = lines[lines.length - 1];
  const text = last.tone === "late" ? last.text.replace("Delayed by", "Late") : last.text;
  const tone = last.tone === "muted" && lines.length > 1 ? "warn" : last.tone;
  return (
    <Tip text={lines.map((l) => l.text).join(" · ")} className={`text-xs font-medium ${TIMING_CLASS[tone]}`}>
      {text}
    </Tip>
  );
}

/** "Fulfilment" column: delivery or pickup, where it goes, who has it, and when it was handed over. */
function FulfilmentCell({ order }: { order: Order }) {
  const isDelivery = order.delivery_type === "delivery";
  const a = order.address_snapshot;
  const place = isDelivery ? [a?.area || a?.city, a?.pincode].filter(Boolean).join(" · ") : "";
  const rider = order.out_for_delivery_by_name;
  const live = order.status === "new";
  // ONE line in the table; everything else is in the hover text and the order window.
  const hover = [
    place,
    order.needed_by && order.status !== "completed" && order.status !== "cancelled" ? `Needed by ${fmtClock(order.needed_by)}` : "",
    order.status === "completed" && order.delivered_at ? `${completedLabel(order.delivery_type)} ${fmtClock(order.delivered_at)}` : "",
    isDelivery && rider && order.status !== "cancelled"
      ? order.status === "completed"
        ? `Delivered by ${rider}`
        : `${rider}${order.out_for_delivery_at ? ` on the road since ${fmtClock(order.out_for_delivery_at)}` : " on the road"}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Tip text={hover} className="flex items-center gap-1.5 text-neutral-200">
      {isDelivery ? (
        <Truck className="h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden="true" />
      ) : (
        <ShoppingBag className="h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden="true" />
      )}
      <span className="font-medium capitalize">{order.delivery_type}</span>
      {isDelivery && rider && order.status !== "cancelled" && <span className="max-w-[7rem] truncate text-neutral-300">· {rider}</span>}
      {isDelivery && !rider && live && isReadyForDispatch(order) && (
        <span className="font-semibold text-rose-300">· no rider yet</span>
      )}
    </Tip>
  );
}

const METHOD_LABEL: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", other: "Other" };

/** "Payment mode" column: HOW it is (or will be) paid, kept apart from WHETHER it is paid. */
function paymentModeOf(o: Order): { label: string; detail: string } {
  const via = o.paid_via ? PAID_VIA_LABEL[o.paid_via] : null;
  if (o.status === "pending_payment") return { label: "Online", detail: "Customer is paying" };
  if (o.payment_method === "cash") {
    return o.payment_status === "paid"
      ? { label: "In person", detail: via ?? (o.delivery_type === "pickup" ? "At pickup" : "On delivery") }
      : { label: o.delivery_type === "pickup" ? "At pickup" : "Cash on delivery", detail: "Cash or UPI" };
  }
  return { label: "Online", detail: via ?? METHOD_LABEL[o.payment_method] ?? "" };
}

/** Notes the kitchen must not miss: per-item notes and the customer's own note. */
function orderNotesOf(order: Order): string[] {
  const items = order.order_items ?? [];
  const cn = customerNote(order);
  return [
    ...items.filter((i) => i.note?.trim()).map((i) => `${i.name}: ${i.note!.trim()}`),
    ...(cn ? [cn] : []),
  ];
}

/**
 * "Items" column, ONE line: the first items, "+N", then two small flags: a note mark when the kitchen has a note to
 * read (hover for it) and "3/5" while the kitchen is preparing (items done / total).
 */
function ItemsCell({ order }: { order: Order }) {
  const items = order.order_items ?? [];
  const shown = items
    .slice(0, 2)
    .map((i) => `${i.name}${i.variant ? ` (${i.variant})` : ""} × ${i.qty}`)
    .join(", ");
  const more = items.length - 2;
  const notes = orderNotesOf(order);
  const open =
    order.status === "new" &&
    !isReadyForDispatch(order) &&
    !("accepted_at" in order && !order.accepted_at && order.kitchen_status !== "preparing");
  const p = open ? itemProgress(order) : null;
  const full = items.map((i) => `${i.name}${i.variant ? ` (${i.variant})` : ""} × ${i.qty}`).join(", ");

  return (
    <div className="flex items-center gap-1.5">
      <Tip text={full} className="min-w-0 truncate">
        {shown || "—"}
        {more > 0 ? ` +${more}` : ""}
      </Tip>
      {notes.length > 0 && (
        <Tip text={`Kitchen notes:\n${notes.join("\n")}`} className="shrink-0">
          <MessageSquare className="h-3.5 w-3.5 text-amber-300" aria-label="Has kitchen notes" />
        </Tip>
      )}
      {p?.tracked && (
        <Tip
          text={`${p.done} of ${p.total} items prepared`}
          className="shrink-0 rounded-full bg-secondary px-1.5 text-[11px] font-semibold text-foreground tabular-nums"
        >
          {p.done}/{p.total}
        </Tip>
      )}
    </div>
  );
}

function AdminOrdersPage() {
  const [orders, setOrders] = useCachedState<Order[]>("admin:orders:list", []);
  /** Current invoice per order id (issued automatically when payment is received). */
  const [invoiceMap, setInvoiceMap] = useCachedState<Record<string, InvoiceSummary>>("admin:orders:invoices", {});
  /** What has happened to each order's returns / refunds / replacements, shown as badges next to its status. */
  const [returnMap, setReturnMap] = useCachedState<Record<string, OrderReturnSummary>>("admin:orders:returns", {});
  // Why each recent order was cancelled and where its refund stands (one small query, read with the orders).
  const [cancelMap, setCancelMap] = useCachedState<Record<string, Cancellation>>("admin:orders:cancellations", {});
  /** Money a rider took at the door and has not settled yet, by order id. */
  const [heldMap, setHeldMap] = useCachedState<Record<string, { amount: number; rider: string | null; userId?: string }>>("admin:orders:held", {});
  /** The rider being settled with, opened from an order window (same dialog as Payments ▸ Rider cash). */
  const [settling, setSettling] = useState<{ account: RiderAccount; orderId: string } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [refundTarget, setRefundTarget] = useState<Order | null>(null);
  const [isLoading, setIsLoading] = useState(() => !hasCache("admin:orders:list"));
  // Order history is never dropped: we load the newest PAGE_SIZE orders and the admin can keep
  // loading older ones. `limitRef` makes live refreshes keep everything already loaded.
  const PAGE_SIZE = 500;
  const limitRef = useRef(PAGE_SIZE);
  /** The quiet "invoice catch-up" runs at most once per visit to this page. */
  const invoiceCatchUpTried = useRef(false);
  const [hasMore, setHasMore] = useCachedState<boolean>("admin:orders:hasMore", false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Matches found by searching the *whole* history on the server (beyond what is loaded).
  const [searchExtra, setSearchExtra] = useState<Order[]>([]);
  // Which list is showing comes from the address (?tab=...), chosen with the pills at the top of this page.
  const { tab: tabFromLink } = Route.useSearch();
  const activeTab: OrdersTab = tabFromLink ?? "new";
  // Re-evaluated every 30 s, and at the exact moment an order's ready time passes, so "ready in 12 min",
  // "Delayed by" and "waiting" stay current without a refresh.
  const now = useNow(orders.map((o) => (o.status === "new" ? o.ready_by : null)));
  const [searchQuery, setSearchQuery] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [deliveryFilter, setDeliveryFilter] = useState("all");
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  // An exchange order is finished with its own dialog (settle the price difference, then hand over).
  const [exchangeCase, setExchangeCase] = useState<ReturnCase | null>(null);
  const [adminNoteInput, setAdminNoteInput] = useState("");
  const [isUpdatingOrder, setIsUpdatingOrder] = useState(false);
  /** The action waiting for the admin's "yes" in the confirmation box. */
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  // Cancel, restore and the "undo" actions belong to the Owner and Managers; a Counter / Biller cannot do them.
  const { roles } = useAuth();
  const canReverse = canReverseOrders(roles);
  // Refunds: Owner, Manager and Counter.
  const canRefund = canAccess(roles, "returns");
  const canSettle = canAccess(roles, "settle-up");
  const openSettle = async (userId: string, orderId: string) => {
    try {
      const accounts = await fetchRiderAccounts();
      const account = accounts?.find((a) => a.user_id === userId);
      if (!account) {
        toast.info("Nothing is left to settle with this rider.");
        fetchRiderHeldMap().then(setHeldMap).catch(() => undefined);
        return;
      }
      setSettling({ account, orderId });
    } catch {
      toast.error("Could not open settle-up. Try again, or use Payments.");
    }
  };

  // New order (phone / walk-in) dialog
  const [showCreateModal, setShowCreateModal] = useState(false);

  const fetchOrders = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from("orders")
        .select("*, order_items(*)")
        .order("created_at", { ascending: false })
        .limit(limitRef.current + 1); // one extra row tells us whether older orders exist

      if (error) throw error;
      const rows = data || [];
      setHasMore(rows.length > limitRef.current);
      const page = rows.slice(0, limitRef.current);
      setOrders(withSortedItems(page));
      // Refunds / replacements / exchanges change in their own tables, so read them alongside the orders.
      fetchReturnSummaries().then(setReturnMap).catch(() => undefined);
      fetchCancellationMap().then(setCancelMap).catch(() => undefined);
      fetchRiderHeldMap().then(setHeldMap).catch(() => undefined);
      const paidIds = page.filter((o) => o.payment_status === "paid" && o.status !== "cancelled").map((o) => o.id);
      fetchInvoiceMap(paidIds).then(async (map) => {
        setInvoiceMap(map);
        // Safety net, run quietly: a paid order should always have an invoice. If one is missing,
        // create it now so staff never see a gap or need a special button.
        if (!invoiceCatchUpTried.current && paidIds.some((id) => !map[id])) {
          invoiceCatchUpTried.current = true;
          try {
            if ((await issueMissingInvoices()) > 0) setInvoiceMap(await fetchInvoiceMap(paidIds));
          } catch (e) {
            console.warn("Invoice catch-up skipped", e);
          }
        }
      });
      if (selectedOrder) {
        const updated = page.find((o) => o.id === selectedOrder.id);
        if (updated) setSelectedOrder(updated);
      }
    } catch (err: any) {
      console.error(err);
      if (!silent) toast.error("Failed to load orders");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders(hasCache("admin:orders:list"));
  }, []);

  const loadOlder = async () => {
    setLoadingMore(true);
    limitRef.current += PAGE_SIZE;
    await fetchOrders(true);
    setLoadingMore(false);
  };

  // Search the full history on the server so an old order can always be found by number,
  // name or phone, even when it hasn't been loaded yet.
  useEffect(() => {
    const q = searchQuery.trim().replace(/[,()%*\\]/g, " ").trim();
    if (!hasMore || q.length < 2) {
      setSearchExtra([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("*, order_items(*)")
        .or(`order_number.ilike.%${q}%,customer_name.ilike.%${q}%,customer_phone.ilike.%${q}%`)
        .order("created_at", { ascending: false })
        .limit(200);
      if (!cancelled && !error) setSearchExtra(withSortedItems(data || []));
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [searchQuery, hasMore]);

  // Loaded orders plus any older search matches, newest first, no duplicates.
  const allOrders = useMemo(() => {
    if (searchExtra.length === 0) return orders;
    const seen = new Set(orders.map((o) => o.id));
    const extra = searchExtra.filter((o) => !seen.has(o.id));
    return extra.length === 0
      ? orders
      : [...orders, ...extra].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [orders, searchExtra]);

  // Live updates + a chime/toast when a new order arrives.
  useOrdersRealtime(() => fetchOrders(true));

  useEffect(() => {
    if (selectedOrder) {
      setAdminNoteInput(selectedOrder.admin_notes || "");
    }
  }, [selectedOrder]);

  const handleUpdateStatus = async (orderId: string, status: OrderStatus) => {
    setIsUpdatingOrder(true);
    try {
      const { error } = await supabase
        .from("orders")
        .update({ status, updated_at: new Date().toISOString() })
        .eq("id", orderId);

      if (error) throw error;
      toast.success(`Order marked as ${STATUS_LABEL[status].toLowerCase()}`);
      fetchOrders(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to update status");
    } finally {
      setIsUpdatingOrder(false);
    }
  };

  /** Hand the order over. If it is not paid yet, `via` records how the money was received. */
  const openExchangeFinish = async (order: Order) => {
    if (isHomeDelivery(order)) {
      toast.error(DELIVERY_ONLY_MESSAGE);
      return;
    }
    if (!canHandOver(order)) {
      toast.error(NOT_READY_MESSAGE);
      return;
    }
    const c = await fetchExchangeCaseForOrder(order.id);
    if (!c) {
      toast.error("Could not find the exchange for this order. Open it from Returns instead.");
      return;
    }
    setExchangeCase(c);
  };

  const handleHandover = async (order: Order, via?: PaidVia) => {
    if (isHomeDelivery(order)) {
      toast.error(DELIVERY_ONLY_MESSAGE);
      return;
    }
    if (!canHandOver(order)) {
      toast.error(NOT_READY_MESSAGE);
      return;
    }
    setIsUpdatingOrder(true);
    try {
      const update: Record<string, unknown> = {
        status: "completed",
        updated_at: new Date().toISOString(),
      };
      if (order.payment_status !== "paid") {
        update.payment_status = "paid";
        update.paid_via = via ?? "cash";
      }
      const { error } = await supabase.from("orders").update(update).eq("id", order.id);
      if (error) throw error;
      toast.success(
        order.payment_status === "paid"
          ? `Order ${completedLabel(order.delivery_type).toLowerCase()}`
          : `${completedLabel(order.delivery_type)} · ${PAID_VIA_LABEL[via ?? "cash"]} received`,
      );
      fetchOrders(true);
    } catch (err: any) {
      toast.error(err.message || "Could not complete the order");
    } finally {
      setIsUpdatingOrder(false);
    }
  };

  /**
   * Record a payment taken before the order is ready (e.g. a pick-up customer who arrives early).
   * Only the payment changes: the order stays "Order received", so it stays on the Kitchen board.
   * The invoice is created by the database the moment the order is marked paid.
   */
  const handleRecordPayment = async (order: Order, via: PaidVia) => {
    setIsUpdatingOrder(true);
    try {
      const { error } = await supabase
        .from("orders")
        .update({ payment_status: "paid", paid_via: via, updated_at: new Date().toISOString() })
        .eq("id", order.id)
        .eq("status", "new");
      if (error) throw error;
      toast.success(`${PAID_VIA_LABEL[via]} payment recorded`);
      fetchOrders(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to record payment");
    } finally {
      setIsUpdatingOrder(false);
    }
  };

  /** Every action that changes an order or its invoice goes through the confirmation box first. */
  const ask = (action: PendingAction) => {
    const reversing = ["cancel", "restore", "undo_payment", "undo_handover"].includes(action.kind);
    if (reversing && !canReverse) {
      toast.error("Please ask a manager to do this.");
      return;
    }
    // Cancelling has its own box: reason, food already made, and what happens to money already paid.
    if (action.kind === "cancel") {
      setCancelTarget(action.order);
      return;
    }
    if (action.kind === "restore" && cancelMap[action.order.id]?.refund_status === "paid") {
      toast.error("The refund for this order was already paid, so it can't be restored. Create a new order instead.");
      return;
    }
    setPendingAction(action);
  };

  const runPendingAction = async () => {
    const a = pendingAction;
    if (!a) return;
    switch (a.kind) {
      case "handover_paid":
        await handleHandover(a.order);
        break;
      case "collect":
        await handleHandover(a.order, a.via);
        break;
      case "record_payment":
        await handleRecordPayment(a.order, a.via);
        break;
      case "cancel":
        await handleUpdateStatus(a.order.id, "cancelled");
        break;
      case "restore":
      case "undo_handover":
        await handleUpdateStatus(a.order.id, "new");
        break;
      case "undo_payment":
        await handleMarkUnpaid(a.order.id);
        break;
    }
    setPendingAction(null);
  };

  /** Correction only: undo a "paid" mark. Normal payments are recorded at handover. */
  const handleMarkUnpaid = async (orderId: string) => {
    setIsUpdatingOrder(true);
    try {
      const { error } = await supabase
        .from("orders")
        .update({ payment_status: "unpaid", updated_at: new Date().toISOString() })
        .eq("id", orderId);

      if (error) throw error;
      toast.success("Payment undone");
      fetchOrders();
    } catch (err: any) {
      toast.error(err.message || "Failed to update payment");
    } finally {
      setIsUpdatingOrder(false);
    }
  };

  const handleSaveAdminNote = async () => {
    if (!selectedOrder) return;
    try {
      const { error } = await supabase
        .from("orders")
        .update({ admin_notes: adminNoteInput, updated_at: new Date().toISOString() })
        .eq("id", selectedOrder.id);

      if (error) throw error;
      toast.success("Admin note saved");
      fetchOrders();
    } catch (err: any) {
      toast.error("Failed to save note");
    }
  };

  // Filtered orders
  const filteredOrders = allOrders.filter((order) => {
    if (activeTab === "ready") {
      if (!isWaitingToLeave(order)) return false;
    } else if (activeTab === "road") {
      if (!isOnTheRoad(order)) return false;
    } else if (activeTab !== "all" && order.status !== activeTab) return false;
    if (paymentFilter !== "all" && order.payment_status !== paymentFilter) return false;
    if (deliveryFilter !== "all" && order.delivery_type !== deliveryFilter) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchNumber = order.order_number.toLowerCase().includes(q);
      const matchName = order.customer_name?.toLowerCase().includes(q);
      const matchPhone = order.customer_phone?.toLowerCase().includes(q);
      if (!matchNumber && !matchName && !matchPhone) return false;
    }

    return true;
  });

  const formatINR = (n: number) => "₹" + n.toLocaleString("en-IN");

  return (
    <>
      <div className="adm-stagger space-y-5">
        {/* Header */}
        <PageHeader title="Orders">
          <RefreshButton onClick={() => fetchOrders()} loading={isLoading} />
          <button onClick={() => setShowCreateModal(true)} className={btn.primary}>
            <Plus className="h-4 w-4" />
            <span>New order</span>
          </button>
        </PageHeader>

        {/* Lists (pills with live counts) and search, on one row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabPills
            to="/admin/orders"
            label="Order lists"
            active={activeTab}
            tabs={STATUS_TABS.map((t) => {
              const n =
                t.value === "all"
                  ? orders.length
                  : t.value === "ready"
                    ? orders.filter(isWaitingToLeave).length
                    : t.value === "road"
                      ? orders.filter(isOnTheRoad).length
                      : orders.filter((o) => o.status === t.value).length;
              return {
                value: t.value,
                label: t.label,
                count: hasMore && t.value === "all" ? `${n}+` : n,
                readyTone: t.value === "ready",
                hideIfEmpty: t.value === "pending_payment",
              };
            })}
          />

          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
            <div className="relative min-w-[14rem] flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search order number, name or phone"
                className="h-10 w-full rounded-full border border-border bg-card pr-4 pl-10 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
            </div>
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              aria-label="Filter by payment"
              className="h-10 rounded-full border border-border bg-card px-4 text-[13px] font-medium text-foreground focus:outline-none"
            >
              <option value="all">All payments</option>
              <option value="unpaid">To collect</option>
              <option value="paid">Paid</option>
            </select>
            <select
              value={deliveryFilter}
              onChange={(e) => setDeliveryFilter(e.target.value)}
              aria-label="Filter by delivery type"
              className="h-10 rounded-full border border-border bg-card px-4 text-[13px] font-medium text-foreground focus:outline-none"
            >
              <option value="all">All deliveries</option>
              <option value="delivery">Delivery</option>
              <option value="pickup">Pickup</option>
            </select>
          </div>
        </div>

        {/* Orders Table */}
        <div className="adm-panel overflow-hidden rounded-2xl border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-left text-[13px]">
              <thead className="border-b border-border bg-secondary/70 text-xs text-muted-foreground">
                <tr>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold">Order</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold">Customer</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold">Contact</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold">Items</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold">Fulfilment</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold">Prep time</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold">Total</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold">Payment</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold">Food status</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold">Source</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold text-center">WhatsApp</th>
                  <th className="whitespace-nowrap py-3 px-4 font-semibold text-center">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {isLoading ? (
                  <tr>
                    <td colSpan={12} className="py-16 text-center text-muted-foreground">
                      Loading…
                    </td>
                  </tr>
                ) : filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="py-16 text-center">
                      <div className="flex flex-col items-center gap-3">
                        <IconTile icon={ShoppingBag} size="lg" />
                        <p className="text-sm font-semibold text-foreground">No orders found</p>
                        <p className="text-[13px] text-muted-foreground">Try another list, or clear the search and filters.</p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((order) => {
                    const cleanPhone = order.customer_phone?.replace(/[^0-9]/g, "");
                    const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
                      `Hello ${order.customer_name}, about your Mithara order ${order.order_number} (${STATUS_LABEL[order.status]}).`
                    )}`;

                    const ready = isWaitingToLeave(order);
                    const onRoad = isOnTheRoad(order);

                    return (
                      <tr
                        key={order.id}
                        className={`cursor-pointer transition-colors ${
                          ready ? "bg-emerald-500/[0.07] hover:bg-emerald-500/10" : "hover:bg-secondary/60"
                        }`}
                        onClick={() => setSelectedOrder(order)}
                      >
                        <td className="relative whitespace-nowrap py-3.5 px-4">
                          {ready && <span className="absolute inset-y-0 left-0 w-1 bg-[#059669]" aria-hidden="true" />}
                          <span className="font-semibold text-[#282345]">{order.order_number}</span>
                          <span className="ml-2 text-xs text-muted-foreground">
                            {new Date(order.created_at).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </td>

                        <td className="whitespace-nowrap py-3.5 px-4">
                          <Tip text={order.customer_name} className="block max-w-[11rem] truncate font-semibold text-foreground">
                            {order.customer_name}
                          </Tip>
                        </td>

                        <td className="whitespace-nowrap py-3.5 px-4 text-neutral-300">
                          {order.customer_phone || <span className="text-neutral-600">—</span>}
                        </td>

                        <td className="py-3.5 px-4 text-neutral-300">
                          <div className="w-64">
                            <ItemsCell order={order} />
                          </div>
                        </td>

                        <td className="whitespace-nowrap py-3.5 px-4 min-w-[9rem]">
                          <FulfilmentCell order={order} />
                        </td>

                        <td className="whitespace-nowrap py-3.5 px-4 min-w-[7rem]">
                          <PrepTimeCell order={order} now={now} />
                        </td>

                        <td className="whitespace-nowrap py-3.5 px-4">
                          {(() => {
                            const outcome = returnOutcomeOf(order, returnMap[order.id]);
                            return outcome ? (
                              <Tip text={`Was ${formatINR(order.total_inr)}, now ${formatINR(outcome.netInr)} after returns`}>
                                <span className="text-xs text-muted-foreground tabular-nums line-through">{formatINR(order.total_inr)}</span>{" "}
                                <span className="font-bold text-foreground tabular-nums">{formatINR(outcome.netInr)}</span>
                              </Tip>
                            ) : (
                              <span className="font-bold text-foreground tabular-nums">{formatINR(order.total_inr)}</span>
                            );
                          })()}
                        </td>

                        <td className="whitespace-nowrap py-3.5 px-4">
                          {(() => {
                            const pay = paymentSummary(order);
                            const outcome = returnOutcomeOf(order, returnMap[order.id]);
                            // One line: the chip says paid / refunded / refund due; next to it, how it was paid (or the money a rider still holds).
                            const cx = cancelledPaymentChip(order, cancelMap[order.id]);
                            const label = cx ? cx.label : outcome ? outcome.paymentLabel : pay.tone === "paid" ? "Paid" : pay.label;
                            const mode = paymentModeOf(order);
                            const how = pay.tone === "paid" ? mode.detail || mode.label : mode.label;
                            const held = order.status !== "cancelled" ? heldMap[order.id] : undefined;
                            return (
                              <span className="inline-flex items-center gap-2">
                                <Tip
                                  text={[outcome?.paymentDetail, `${mode.label}${mode.detail ? ` · ${mode.detail}` : ""}`].filter(Boolean).join(" · ")}
                                  className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${cx ? (cx.tone === "danger" ? TONE.danger : TONE.neutral) : outcome ? OUTCOME_CLASS[outcome.tone] : PAYMENT_TONE_CLASS[pay.tone]}`}
                                >
                                  {label}
                                </Tip>
                                {held ? (
                                  <Tip
                                    text={`${held.rider ?? "A rider"} took ${formatINR(held.amount)} at the door and has not settled it yet.\nSee Payments, then Rider cash.`}
                                    className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE.warn}`}
                                  >
                                    Rider holds {formatINR(held.amount)}
                                  </Tip>
                                ) : (
                                  <span className="text-xs text-muted-foreground">
                                    {how}
                                    {order.payment_mode === "demo" && order.payment_method !== "cash" && (
                                      <>
                                        {" "}
                                        <DemoBadge />
                                      </>
                                    )}
                                  </span>
                                )}
                              </span>
                            );
                          })()}
                        </td>

                        <td className="whitespace-nowrap py-3.5 px-4">
                          {(() => {
                            const head = headlineStatusOf(order, now, returnMap[order.id], cancelMap[order.id]);
                            const extra = head.fromMoney ? returnBadgesOf(returnMap[order.id]).map((b) => b.label) : [];
                            return (
                              <Tip
                                text={extra.length > 0 ? `${head.label} · ${extra.join(" · ")}` : undefined}
                                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${head.className}`}
                              >
                                {ready && <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />}
                                {onRoad && <Truck className="h-3.5 w-3.5" aria-hidden="true" />}
                                {head.label}
                              </Tip>
                            );
                          })()}
                        </td>

                        <td className="whitespace-nowrap py-3.5 px-4 text-xs text-muted-foreground">
                          <Tip text={order.created_by_name && order.source !== "website" ? `Entered by ${order.created_by_name}` : undefined}>
                            {SOURCE_LABEL[order.source ?? "website"]}
                          </Tip>
                        </td>

                        <td className="py-3.5 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-center">
                            <WhatsAppButton href={waUrl} size="sm" />
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => setSelectedOrder(order)}
                            title="View complete order details"
                            aria-label="View complete order details"
                            className="rounded-full p-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-[#282345]"
                          >
                            <Eye className="h-[18px] w-[18px]" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {!isLoading && (
            <div className="flex flex-col items-center gap-2 border-t border-border px-4 py-4 text-xs text-muted-foreground sm:flex-row sm:justify-between">
              <span>
                {hasMore
                  ? `Showing the ${orders.length} most recent orders. Older orders are kept — load them below, or search to find any order.`
                  : `All ${orders.length} orders loaded.`}
              </span>
              {hasMore && (
                <button
                  onClick={loadOlder}
                  disabled={loadingMore}
                  className="rounded-full border border-border bg-card px-4 py-2 font-semibold text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                >
                  {loadingMore ? "Loading…" : `Load ${PAGE_SIZE} older orders`}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Selected Order Detail Modal */}
        {selectedOrder && (() => {
          const o = selectedOrder;
          const outcome = returnOutcomeOf(o, returnMap[o.id]);
          const pay = paymentSummary(o);
          const home = isHomeDelivery(o);
          const note = customerNote(o);
          const inv = invoiceMap[o.id];
          const badges = returnBadgesOf(returnMap[o.id]);
          const prog = itemProgress(o);
          const kitchenReady = isReadyForDispatch(o);
          const paid = o.payment_status === "paid";
          const addr = o.address_snapshot;
          const addrLine = addr
            ? [addr.flat, addr.building, addr.street, addr.area, addr.city, addr.pincode].filter(Boolean).join(", ")
            : "";
          const totalQty = (o.order_items ?? []).reduce((n, i) => n + i.qty, 0);

          // Food status: one plain word for where the order is.
          const food = foodStatusOf(o, now);
          const head = headlineStatusOf(o, now, returnMap[o.id], cancelMap[o.id]);
          const foodLabel = head.label;
          const foodClass = head.className;
          const kitchenText =
            o.status === "completed"
              ? "Done"
              : kitchenReady
                ? "Ready"
                : o.kitchen_status === "preparing"
                  ? "Preparing"
                  : o.accepted_at
                    ? "Accepted"
                    : "Not accepted yet";
          const eta = o.status === "new" && !kitchenReady ? etaLabel(o, now) : null;
          const cancel = cancelMap[o.id];
          const cx = cancelledPaymentChip(o, cancel);

          // The one thing to do next (or a short line saying what is happening).
          const nextStep = (() => {
            if (o.status === "new" && home) {
              const readyBy = o.ready_by ? ` · ready by ${fmtClock(o.ready_by)}` : "";
              const where =
                o.kitchen_status !== "ready"
                  ? o.kitchen_status === "preparing"
                    ? `Being prepared${readyBy}`
                    : o.accepted_at
                      ? `Accepted${readyBy}`
                      : "Kitchen hasn't accepted this order yet"
                  : o.out_for_delivery_by
                    ? `On the road${o.out_for_delivery_by_name ? ` · ${o.out_for_delivery_by_name}` : ""}`
                    : "Ready · waiting for a delivery person";
              return (
                <section className="rounded-xl border border-border bg-secondary/50 p-4">
                  <p className="text-sm font-semibold text-foreground">{where}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {paid ? "Paid · nothing to collect." : `Collect ${formatINR(o.total_inr)} as cash on delivery.`} The delivery person marks it delivered.
                  </p>
                </section>
              );
            }
            if (o.status === "new" && !home && paid) {
              return (
                <section className="space-y-3 rounded-xl border border-border bg-secondary/50 p-4">
                  <div>
                    <p className="text-sm font-semibold text-foreground">{o.is_exchange ? "Exchange order" : "Paid · nothing to collect"}</p>
                    {o.is_exchange && <p className="text-xs text-muted-foreground">Settle the price difference, then mark it done.</p>}
                  </div>
                  {canHandOver(o) ? (
                    <button
                      disabled={isUpdatingOrder}
                      onClick={() => (o.is_exchange ? void openExchangeFinish(o) : ask({ kind: "handover_paid", order: o }))}
                      className={`${btn.primary} w-full`}
                    >
                      {o.is_exchange ? "Complete exchange" : o.delivery_type === "pickup" ? "Customer collected" : "Mark delivered"}
                    </button>
                  ) : (
                    <p className="text-xs text-muted-foreground">Waiting for the kitchen to mark it ready.</p>
                  )}
                </section>
              );
            }
            if (o.status === "new" && !home && !paid) {
              // Kitchen finished: collect and hand over in one go. Not finished yet (a pick-up customer arrived
              // early and wants to pay): only record the payment, the order stays in the kitchen.
              const readyNow = o.kitchen_status === "ready";
              const kind = readyNow ? "collect" : "record_payment";
              return (
                <section className="space-y-3 rounded-xl border border-border bg-secondary/50 p-4">
                  <p className="text-sm font-semibold text-foreground">
                    Collect {formatINR(o.total_inr)}
                    {readyNow ? " at pickup" : ""}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      disabled={isUpdatingOrder}
                      onClick={() => ask({ kind, order: o, via: "cash" })}
                      className={btn.primary}
                    >
                      {readyNow ? "Cash & collected" : "Record cash"}
                    </button>
                    <button
                      disabled={isUpdatingOrder}
                      onClick={() => ask({ kind, order: o, via: "upi" })}
                      className={btn.primary}
                    >
                      {readyNow ? "UPI & collected" : "Record UPI"}
                    </button>
                  </div>
                  {!readyNow && (
                    <p className="text-xs text-muted-foreground">Not ready yet. Recording the payment keeps the order in the kitchen until the customer collects it.</p>
                  )}
                </section>
              );
            }
            if (o.status === "completed") {
              const showReturns = paid && canRefund && !o.is_replacement && !o.is_exchange;
              if (!outcome && !showReturns) return null;
              return (
                <section className="space-y-3 rounded-xl border border-border bg-secondary/50 p-4">
                  {outcome && (
                    <p className="text-sm text-foreground">
                      {outcome.statusLabel}. {outcomeSentence(outcome, o.total_inr)}
                    </p>
                  )}
                  {/* Owner, Manager and Counter can record a return / refund once the order is paid and handed over. */}
                  {showReturns && <OrderReturnsPanel key={o.id} order={o} onChanged={() => fetchOrders(true)} />}
                </section>
              );
            }
            if (o.status === "pending_payment") {
              return (
                <section className="rounded-xl border border-border bg-secondary/50 p-4">
                  <p className="text-sm text-foreground">The customer is still paying online. It becomes an order once payment goes through.</p>
                </section>
              );
            }
            if (o.status === "cancelled") {
              const amount = cancel?.amount_paid_inr ?? o.total_inr;
              const money = "₹" + amount.toLocaleString("en-IN");
              const refundDone = cancel?.refund_status === "paid";
              const waText = refundDone
                ? `Hi ${o.customer_name}, your Mithara order ${o.order_number} was cancelled. Your refund of ${money} has been sent${cancel?.refund_method ? ` by ${REFUND_METHOD_LABEL[cancel.refund_method]}` : ""}. Sorry for the trouble.`
                : paid
                  ? `Hi ${o.customer_name}, your Mithara order ${o.order_number} was cancelled. Your refund of ${money} will be sent to you shortly. Sorry for the trouble.`
                  : `Hi ${o.customer_name}, your Mithara order ${o.order_number} was cancelled. Sorry for the trouble.`;
              return (
                <section className="space-y-3 rounded-xl border border-border bg-secondary/50 p-4">
                  <div>
                    <p className="text-sm font-semibold text-foreground">
                      Cancelled{cancel ? ` · ${CANCEL_REASON_LABEL[cancel.reason]}` : ""}
                    </p>
                    {cancel?.note && <p className="mt-0.5 text-sm text-foreground">{cancel.note}</p>}
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {cancel
                        ? `${cancel.cancelled_by_name ? `By ${cancel.cancelled_by_name} · ` : ""}${fmtDateTime(cancel.cancelled_at)}`
                        : "Cancelled before reasons were recorded."}
                      {cancel?.food_made ? " · Food was already made, not returned to stock." : ""}
                    </p>
                  </div>
                  {paid ? (
                    refundDone ? (
                      <div className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground">
                        Refunded {money}
                        {cancel?.refund_method ? ` by ${REFUND_METHOD_LABEL[cancel.refund_method]}` : ""}
                        {cancel?.refund_reference ? ` · Ref ${cancel.refund_reference}` : ""}
                        <span className="block text-xs text-muted-foreground">
                          {cancel?.refund_paid_by_name ? `By ${cancel.refund_paid_by_name} · ` : ""}
                          {cancel?.refund_paid_at ? fmtDateTime(cancel.refund_paid_at) : ""}
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2">
                        <p className="text-sm text-rose-700">
                          {cancel ? `Refund due: ${money}. Not paid back yet.` : `Refund not recorded. ${money} was paid.`}
                        </p>
                        {canRefund && (
                          <button
                            disabled={isUpdatingOrder}
                            onClick={() => setRefundTarget(o)}
                            className={btn.primarySm}
                          >
                            Record refund
                          </button>
                        )}
                      </div>
                    )
                  ) : (
                    <p className="text-xs text-muted-foreground">Nothing was paid, so there is no refund.</p>
                  )}
                  <a
                    href={`https://wa.me/${o.customer_phone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(waText)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
                  >
                    Message customer on WhatsApp
                  </a>
                </section>
              );
            }
            return null;
          })();

          return (
          <ModalBackdrop onClose={() => setSelectedOrder(null)}>
            <div className={`${MODAL_CARD} max-w-2xl`}>
              {/* Header: what order it is, when it came in, and where it stands */}
              <ModalHeader
                icon={Receipt}
                title={<span className="tabular-nums">{o.order_number}</span>}
                subtitle={`Placed ${fmtDateTime(o.created_at)}${o.source && o.source !== "website" && o.created_by_name ? ` by ${o.created_by_name}` : ""}${o.needed_by ? ` · Needed by ${fmtDateTime(o.needed_by)}` : ""}`}
                onClose={() => setSelectedOrder(null)}
                chips={
                  <>
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${foodClass}`}>{foodLabel}</span>
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        cx ? (cx.tone === "danger" ? TONE.danger : TONE.neutral) : outcome ? OUTCOME_CLASS[outcome.tone] : PAYMENT_TONE_CLASS[pay.tone]
                      }`}
                    >
                      {cx ? cx.label : outcome ? outcome.paymentLabel : pay.label}
                    </span>
                    <StatusChip tone="neutral">{o.delivery_type === "pickup" ? "Pickup" : "Delivery"}</StatusChip>
                    <StatusChip tone="neutral">{SOURCE_LABEL[o.source ?? "website"]}</StatusChip>
                    {o.is_exchange && <StatusChip tone="neutral">Exchange</StatusChip>}
                    {o.is_replacement && <StatusChip tone="neutral">Replacement</StatusChip>}
                    {o.payment_mode === "demo" && o.payment_method !== "cash" && <DemoBadge />}
                    {head.fromMoney && badges.map((b) => (
                      <span key={b.label} className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${RETURN_BADGE_CLASS[b.tone]}`}>
                        {b.label}
                      </span>
                    ))}
                  </>
                }
              />

              <div className={`${MODAL_BODY} space-y-4`}>
                {/* Next step */}
                {nextStep}

                {/* Who, and where to */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <DetailCard
                    title="Customer"
                    right={<WhatsAppButton href={`https://wa.me/${o.customer_phone.replace(/[^0-9]/g, "")}`} size="sm" />}
                  >
                    <p className="text-sm font-semibold text-foreground">{o.customer_name}</p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-foreground">
                      <Phone className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                      {o.customer_phone}
                    </p>
                    {o.customer_email && <p className="mt-0.5 break-all text-xs text-muted-foreground">{o.customer_email}</p>}
                  </DetailCard>

                  <DetailCard title={o.delivery_type === "pickup" ? "Pickup" : "Delivery"}>
                    {o.delivery_type === "pickup" ? (
                      <p className="text-sm text-foreground">Collect from the Mithara kitchen</p>
                    ) : addr ? (
                      <div className="space-y-1 text-sm">
                        {addr.label && <p className="font-medium text-foreground">{addr.label}</p>}
                        <p className="text-foreground">{addrLine || "No address recorded"}</p>
                        {addr.instructions && <p className="text-xs text-muted-foreground">Instructions: {addr.instructions}</p>}
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">No address recorded</p>
                    )}
                    {home &&
                      (o.out_for_delivery_by_name || o.out_for_delivery_at || o.delivered_at ? (
                        <div className="mt-3 border-t border-border pt-2">
                          {o.out_for_delivery_by_name && <DetailRow label="Delivery person">{o.out_for_delivery_by_name}</DetailRow>}
                          {o.out_for_delivery_at && <DetailRow label="Left at">{fmtDateTime(o.out_for_delivery_at)}</DetailRow>}
                          {o.delivered_at && <DetailRow label="Delivered at">{fmtDateTime(o.delivered_at)}</DetailRow>}
                        </div>
                      ) : o.status === "new" ? (
                        <p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">No delivery person yet</p>
                      ) : null)}
                  </DetailCard>
                </div>

                {/* What was ordered, with the bill right under it */}
                <DetailCard title="Items" right={<span className="text-xs text-muted-foreground">{totalQty} in total</span>}>
                  <div className="divide-y divide-border">
                    {o.order_items?.map((item) => (
                      <div key={item.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="text-foreground">
                            <span className="font-medium">{item.name}</span>
                            {item.variant && <span className="text-muted-foreground"> ({item.variant})</span>}
                            <span className="text-foreground"> × {item.qty}</span>
                          </p>
                          {item.note && (
                            <p className="mt-0.5 border-l-2 border-border pl-2 text-xs text-foreground">Note: {item.note}</p>
                          )}
                        </div>
                        <span className="shrink-0 tabular-nums text-foreground">{formatINR(item.unit_price * item.qty)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 space-y-1 border-t border-border pt-2 text-sm">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Subtotal</span>
                      <span className="tabular-nums text-foreground">{formatINR(o.subtotal_inr)}</span>
                    </div>
                    {(o.discount_inr ?? 0) > 0 && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>Discount{o.discount_reason ? ` · ${o.discount_reason}` : ""}</span>
                        <span className="tabular-nums text-emerald-700">− {formatINR(o.discount_inr ?? 0)}</span>
                      </div>
                    )}
                    {o.delivery_type === "delivery" && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>Delivery</span>
                        <span className={`tabular-nums ${o.delivery_fee_inr > 0 ? "text-foreground" : "text-emerald-700"}`}>
                          {o.delivery_fee_inr > 0 ? formatINR(o.delivery_fee_inr) : "Free"}
                        </span>
                      </div>
                    )}
                    {(o.tax_inr ?? 0) > 0 && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>
                          {o.tax_label || "Tax"}
                          {o.tax_rate ? ` (${o.tax_rate}%)` : ""}
                          {o.tax_inclusive ? " · included" : ""}
                        </span>
                        <span className="tabular-nums text-foreground">{formatINR(o.tax_inr ?? 0)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-dashed border-border pt-2 font-semibold text-foreground">
                      <span>Total</span>
                      <span className="tabular-nums">{formatINR(o.total_inr)}</span>
                    </div>
                  </div>
                </DetailCard>

                {/* Kitchen: who has it, how long, and what is done */}
                {(o.status === "new" || o.status === "completed") && (
                  <DetailCard title="Kitchen">
                    <DetailRow label="Status">{kitchenText}</DetailRow>
                    {o.accepted_at && <DetailRow label="Accepted">{fmtDateTime(o.accepted_at)}</DetailRow>}
                    {o.prep_minutes ? <DetailRow label="Prep time">{fmtMins(o.prep_minutes)}</DetailRow> : null}
                    {o.ready_by && o.status === "new" && !kitchenReady && (
                      <DetailRow label="Ready by">
                        {fmtClock(o.ready_by)}
                        {eta && <span className={isDelayed(o, now) ? " font-semibold text-rose-600" : " text-muted-foreground"}> · {eta}</span>}
                      </DetailRow>
                    )}
                    {o.ready_at && <DetailRow label="Ready at">{fmtClock(o.ready_at)}</DetailRow>}
                    {o.status === "new" && !kitchenReady && prog.tracked && (
                      <DetailRow label="Items prepared">
                        {prog.done} of {prog.total}
                      </DetailRow>
                    )}
                  </DetailCard>
                )}

                {/* Payment: one place for how it was paid, the invoice, and undo */}
                <DetailCard
                  title="Payment"
                  right={
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                        cx ? (cx.tone === "danger" ? TONE.danger : TONE.neutral) : PAYMENT_TONE_CLASS[pay.tone]
                      }`}
                    >
                      {cx ? cx.label : pay.label}
                    </span>
                  }
                >
                  <p className="text-sm text-foreground">
                    {paid
                      ? `${o.paid_via ? PAID_VIA_LABEL[o.paid_via] : pay.detail}${o.paid_at ? ` · ${fmtDateTime(o.paid_at)}` : ""}`
                      : o.payment_method === "cash"
                        ? (o.delivery_type === "pickup" ? "Pays at pickup" : "Cash on delivery")
                        : "Paying online"}
                  </p>
                  {(() => {
                    const held = o.status !== "cancelled" ? heldMap[o.id] : undefined;
                    if (!held) return null;
                    const who = held.rider ?? "The rider";
                    return (
                      <div className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs ${TONE.warn}`}>
                        <span className="font-medium">
                          {who} took {formatINR(held.amount)} at the door and has not handed it in yet.
                        </span>
                        {canSettle && held.userId ? (
                          <button
                            type="button"
                            onClick={() => void openSettle(held.userId!, o.id)}
                            className="shrink-0 rounded-full bg-[#282345] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1c1733]"
                          >
                            Settle up with {who}
                          </button>
                        ) : (
                          <span className="shrink-0 text-[11px]">Settle in Payments ▸ Rider cash</span>
                        )}
                      </div>
                    );
                  })()}
                  {paid && o.status !== "cancelled" && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/60 px-3 py-2 text-xs">
                      <span className="text-muted-foreground">
                        Invoice{" "}
                        {inv ? (
                          <span className="font-mono font-bold text-foreground">
                            {inv.invoice_number}
                            {inv.is_test ? " (test)" : ""}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">is being created…</span>
                        )}
                      </span>
                      {inv && (
                        <a
                          href={invoiceHref(inv.id)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 font-medium text-foreground hover:bg-secondary"
                        >
                          <FileText className="h-3.5 w-3.5" /> View invoice
                        </a>
                      )}
                    </div>
                  )}
                  {canReverse && paid && o.status !== "cancelled" && (
                    <button
                      disabled={isUpdatingOrder}
                      onClick={() => ask({ kind: "undo_payment", order: o })}
                      title="Use this if payment was recorded by mistake. The invoice will be marked Cancelled."
                      className="mt-3 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-60"
                    >
                      Undo payment
                    </button>
                  )}
                </DetailCard>

                {/* Notes: the customer's, and our own */}
                <DetailCard title="Notes">
                  {note && (
                    <div className="mb-3">
                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        Customer&apos;s note
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-foreground">{note}</p>
                    </div>
                  )}
                  <label htmlFor="order-staff-note" className="text-xs text-muted-foreground">
                    Staff note
                  </label>
                  <div className="mt-1 flex gap-2">
                    <input
                      id="order-staff-note"
                      type="text"
                      value={adminNoteInput}
                      onChange={(e) => setAdminNoteInput(e.target.value)}
                      placeholder="e.g. VIP customer, extra pistachios"
                      className="flex-1 rounded-xl border border-border bg-neutral-950 px-3 py-2 text-xs text-foreground focus:border-amber-500 focus:outline-none"
                    />
                    <button
                      onClick={handleSaveAdminNote}
                      className={btn.secondary}
                    >
                      Save
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">Shown on the Kitchen screen and KOT.</p>
                </DetailCard>

                {/* Same place on every order: cancel / restore / undo hand over */}
                {canReverse && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                    {o.status === "cancelled" ? (
                      <button
                        disabled={isUpdatingOrder}
                        onClick={() => ask({ kind: "restore", order: o })}
                        className="text-xs font-semibold text-foreground hover:text-foreground disabled:opacity-60"
                      >
                        Restore order
                      </button>
                    ) : (
                      <button
                        disabled={isUpdatingOrder}
                        onClick={() => ask({ kind: "cancel", order: o })}
                        className="text-xs font-semibold text-rose-600 hover:text-rose-700 disabled:opacity-60"
                      >
                        Cancel order
                      </button>
                    )}
                    {o.status === "completed" && (
                      <button
                        disabled={isUpdatingOrder}
                        onClick={() => ask({ kind: "undo_handover", order: o })}
                        className="text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-60"
                      >
                        {o.delivery_type === "pickup" ? "Undo collected" : "Undo delivered"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </ModalBackdrop>
          );
        })()}

        {/* New order for phone / walk-in customers */}
        {showCreateModal && (
          <StaffOrderDialog
            onClose={() => setShowCreateModal(false)}
            onCreated={() => {
              setShowCreateModal(false);
              void fetchOrders(true);
            }}
          />
        )}
      </div>

      {/* Confirmation box: says what will happen before any order/payment/invoice change */}
      {exchangeCase && (
        <ExchangeFinishDialog
          caseId={exchangeCase.id}
          caseNumber={exchangeCase.case_number}
          orderNumber={exchangeCase.order_number}
          difference={Number(exchangeCase.exchange_difference ?? 0)}
          mode="staff"
          onClose={() => setExchangeCase(null)}
          onDone={() => {
            setExchangeCase(null);
            setSelectedOrder(null);
            fetchOrders(true);
          }}
        />
      )}

      {cancelTarget && (
        <CancelOrderDialog
          order={cancelTarget}
          hasInvoice={!!invoiceMap[cancelTarget.id]}
          onClose={() => setCancelTarget(null)}
          onDone={() => {
            setCancelTarget(null);
            setSelectedOrder(null);
            fetchOrders(true);
          }}
        />
      )}

      {refundTarget && (
        <PayRefundDialog
          order={refundTarget}
          amount={cancelMap[refundTarget.id]?.amount_paid_inr ?? refundTarget.total_inr}
          onClose={() => setRefundTarget(null)}
          onDone={() => {
            setRefundTarget(null);
            fetchOrders(true);
          }}
        />
      )}

      {settling && (
        <SettleDialog
          account={settling.account}
          highlightOrderId={settling.orderId}
          onClose={() => setSettling(null)}
          onDone={async () => {
            setSettling(null);
            // The "Rider holds" notes and the sidebar number clear at once, here and on the Payments page.
            await fetchOrders(true);
          }}
        />
      )}

      {pendingAction && (() => {
        const copy = describeAction(pendingAction, invoiceMap[pendingAction.order.id]);
        return (
          <ConfirmDialog
            title={copy.title}
            intro={copy.intro}
            effects={copy.effects}
            confirmLabel={copy.confirmLabel}
            cancelLabel={copy.cancelLabel}
            tone={copy.tone}
            busy={isUpdatingOrder}
            onConfirm={runPendingAction}
            onClose={() => setPendingAction(null)}
          />
        );
      })()}
    </>
  );
}
