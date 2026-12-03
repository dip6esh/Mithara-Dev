import { useState, useEffect, useMemo, useRef, type ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { supabase } from "../../lib/supabase";
import { cacheGet, cacheSet, hasCache, useCachedState } from "../../lib/adminCache";
import { fetchInvoiceMap, invoiceHref, issueMissingInvoices, type InvoiceSummary } from "../../lib/invoice";
import { Order, OrderStatus, DeliveryType, PaidVia } from "../../lib/types";
import { DELIVERY_ONLY_MESSAGE, NOT_READY_MESSAGE, canHandOver, isHomeDelivery, isReadyForDispatch, itemProgress, readyLabel, etaLabel, isDelayed } from "../../lib/kitchen";
import { TONE } from "../../lib/adminTones";
import { PAID_VIA_LABEL, PAYMENT_TONE_CLASS, STATUS_LABEL, paymentSummary } from "../../lib/orderFlow";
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
  RefreshCw,
  Phone,
  MapPin,
  FileText,
  DollarSign,
  AlertCircle,
  X,
  PackageCheck,
} from "lucide-react";
import { WhatsAppButton } from "../../components/admin/WhatsAppButton";
import { toast } from "sonner";
import { ModalBackdrop } from "../../components/ModalBackdrop";
import { ConfirmDialog } from "../../components/admin/ConfirmDialog";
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
  // ?tab=... picks which list is shown. The sidebar (Orders ▸ Received / Ready / ...) and the "order ready"
  // toast both link here, so the list always matches the address bar and the browser's Back button.
  validateSearch: (search: Record<string, unknown>): { tab?: OrdersTab } => ({
    tab: ORDERS_TABS.includes(search.tab as OrdersTab) ? (search.tab as OrdersTab) : undefined,
  }),
  head: () => ({
    meta: [{ title: "Mithara Admin — Orders" }],
  }),
  component: AdminOrdersPage,
});

const ORDERS_TABS = ["new", "ready", "completed", "cancelled", "pending_payment", "all"] as const;
type OrdersTab = (typeof ORDERS_TABS)[number];

const STATUS_TABS: { label: string; value: OrdersTab }[] = [
  { label: "Received", value: "new" },
  { label: "Ready", value: "ready" },
  { label: "Handed over", value: "completed" },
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
    <span className="inline-flex items-center rounded-full border border-neutral-700 bg-neutral-800/60 px-1.5 py-px text-[9px] font-bold uppercase tracking-wider text-neutral-300">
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
    <section className="rounded-2xl border border-neutral-800 bg-neutral-950/40 p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">{title}</h3>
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
      <span className="text-neutral-400">{label}</span>
      <span className="text-right text-neutral-100">{children}</span>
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
 * disagree. Not accepted · Accepted · Preparing · Ready · Handed over · Cancelled · Waiting for payment.
 * A not-yet-accepted order also shows how long it has been waiting, turning red after 15 minutes.
 */
function foodStatusOf(o: Order, now: number): { label: string; className: string } {
  if (o.status === "cancelled") return { label: "Cancelled", className: STATUS_BADGE.cancelled };
  if (o.status === "completed") return { label: "Handed over", className: STATUS_BADGE.completed };
  if (o.status === "pending_payment") return { label: "Waiting for payment", className: STATUS_BADGE.pending_payment };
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

/** "Prep time" column: when the food will be (or was) ready, and how late it is. */
function PrepTimeCell({ order, now }: { order: Order; now: number }) {
  const lines = prepTimingOf(order, now);
  if (lines.length === 0) return <span className="text-neutral-600">—</span>;
  return (
    <div className="space-y-0.5">
      {lines.map((l) => (
        <div key={l.text} className={`text-[11px] ${TIMING_CLASS[l.tone]}`}>
          {l.text}
        </div>
      ))}
    </div>
  );
}

/** "Fulfilment" column: delivery or pickup, where it goes, who has it, and when it was handed over. */
function FulfilmentCell({ order }: { order: Order }) {
  const isDelivery = order.delivery_type === "delivery";
  const a = order.address_snapshot;
  const place = isDelivery ? [a?.area || a?.city, a?.pincode].filter(Boolean).join(" · ") : "";
  const rider = order.out_for_delivery_by_name;
  const live = order.status === "new";

  return (
    <div className="space-y-0.5">
      <div className="flex items-center gap-1.5 text-neutral-200">
        {isDelivery ? (
          <Truck className="h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden="true" />
        ) : (
          <ShoppingBag className="h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden="true" />
        )}
        <span className="font-medium capitalize">{order.delivery_type}</span>
      </div>
      {place && (
        <div className="flex items-center gap-1 text-[11px] text-neutral-400" title={place}>
          <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{place}</span>
        </div>
      )}
      {order.status === "completed" && order.delivered_at && (
        <div className="text-[11px] text-neutral-400">Handed over {fmtClock(order.delivered_at)}</div>
      )}
      {isDelivery && rider && order.status !== "cancelled" && (
        <div className="text-[11px] text-neutral-300">
          {order.status === "completed"
            ? `Delivered by ${rider}`
            : `${rider}${order.out_for_delivery_at ? ` · out since ${fmtClock(order.out_for_delivery_at)}` : " · out for delivery"}`}
        </div>
      )}
      {isDelivery && !rider && live && isReadyForDispatch(order) && (
        <div className="text-[11px] font-semibold text-rose-300">No rider yet</div>
      )}
    </div>
  );
}

const METHOD_LABEL: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", other: "Other" };

/** "Payment mode" column: HOW it is (or will be) paid, kept apart from WHETHER it is paid. */
function paymentModeOf(o: Order): { label: string; detail: string } {
  const via = o.paid_via ? PAID_VIA_LABEL[o.paid_via] : null;
  if (o.status === "pending_payment") return { label: "Online", detail: "Customer is paying" };
  if (o.payment_method === "cash") {
    return o.payment_status === "paid"
      ? { label: "In person", detail: via ?? "At handover" }
      : { label: "At handover", detail: "Cash or UPI" };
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

/** "Items" column: first two items, "+N more" and the total quantity. */
function ItemsCell({ order }: { order: Order }) {
  const items = order.order_items ?? [];
  const shown = items
    .slice(0, 2)
    .map((i) => `${i.name}${i.variant ? ` (${i.variant})` : ""} × ${i.qty}`)
    .join(", ");
  const more = items.length - 2;
  const totalQty = items.reduce((n, i) => n + i.qty, 0);

  return (
    <>
      <div className="truncate" title={items.map((i) => `${i.name} × ${i.qty}`).join(", ")}>
        {shown || "—"}
      </div>
      {items.length > 1 && (
        <div className="text-[10px] text-neutral-500">
          {more > 0 ? `+${more} more · ` : ""}
          {totalQty} in total
        </div>
      )}
    </>
  );
}

/** "Kitchen notes" column: the notes the kitchen must not miss, or a dash when there are none. */
function NotesCell({ order }: { order: Order }) {
  const notes = orderNotesOf(order);
  if (notes.length === 0) return <span className="text-neutral-600">—</span>;
  return (
    <div className="space-y-0.5" title={notes.join("\n")}>
      {notes.slice(0, 2).map((n) => (
        <div key={n} className="flex items-start gap-1 text-[11px] font-medium text-neutral-200">
          <MessageSquare className="mt-0.5 h-3 w-3 shrink-0 text-neutral-400" aria-hidden="true" />
          <span className="line-clamp-2">{n}</span>
        </div>
      ))}
      {notes.length > 2 && <div className="text-[10px] text-neutral-400">+{notes.length - 2} more</div>}
    </div>
  );
}

/** "Items prepared" column: "Not accepted yet", or "3/5 items prepared" with a thin bar. */
function KitchenProgressCell({ order }: { order: Order }) {
  const dash = <span className="text-neutral-600">—</span>;
  if (order.status !== "new" || isReadyForDispatch(order)) return dash;

  // Not accepted yet: nothing is being prepared, so no item count (the Food status badge says "Not accepted").
  if ("accepted_at" in order && !order.accepted_at && order.kitchen_status !== "preparing") return dash;

  const p = itemProgress(order);
  if (p.tracked) {
    const pct = Math.round((p.done / p.total) * 100);
    return (
      <div className="w-32">
        <div className="text-[10px] font-semibold text-neutral-300">
          {p.done}/{p.total} items prepared
        </div>
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-neutral-800">
          <div className="h-full rounded-full bg-neutral-100" style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  }
  if (order.kitchen_status === "preparing") {
    return <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-300">In the kitchen</div>;
  }
  return dash;
}

function AdminOrdersPage() {
  const [orders, setOrders] = useCachedState<Order[]>("admin:orders:list", []);
  /** Current invoice per order id (issued automatically when payment is received). */
  const [invoiceMap, setInvoiceMap] = useCachedState<Record<string, InvoiceSummary>>("admin:orders:invoices", {});
  /** What has happened to each order's returns / refunds / replacements, shown as badges next to its status. */
  const [returnMap, setReturnMap] = useCachedState<Record<string, OrderReturnSummary>>("admin:orders:returns", {});
  // Why each recent order was cancelled and where its refund stands (one small query, read with the orders).
  const [cancelMap, setCancelMap] = useCachedState<Record<string, Cancellation>>("admin:orders:cancellations", {});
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
  // Which list is showing comes from the address (?tab=...), chosen in the sidebar under Orders.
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

  // Manual order modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newCustName, setNewCustName] = useState("");
  const [newCustPhone, setNewCustPhone] = useState("");
  const [newDeliveryType, setNewDeliveryType] = useState<DeliveryType>("delivery");
  const [newAddress, setNewAddress] = useState("");
  const [newItemsText, setNewItemsText] = useState("");
  const [newTotal, setNewTotal] = useState("");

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
          ? "Order handed over"
          : `Handed over · ${PAID_VIA_LABEL[via ?? "cash"]} received`,
      );
      fetchOrders(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to hand over order");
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

  const handleCreateManualOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName || !newCustPhone || !newTotal) {
      toast.error("Please fill in customer name, phone, and total amount.");
      return;
    }

    try {
      const totalNum = parseInt(newTotal.replace(/[^0-9]/g, ""), 10) || 0;
      const { data: orderData, error: orderErr } = await supabase
        .from("orders")
        .insert({
          customer_name: newCustName,
          customer_phone: newCustPhone,
          delivery_type: newDeliveryType,
          status: "new",
          payment_status: "unpaid",
          payment_method: "cash",
          total_inr: totalNum,
          subtotal_inr: totalNum,
          address_snapshot: { street: newAddress },
        })
        .select()
        .single();

      if (orderErr) throw orderErr;

      // Add order item
      await supabase.from("order_items").insert({
        order_id: orderData.id,
        name: newItemsText || "Custom Order",
        unit_price: totalNum,
        qty: 1,
      });

      toast.success(`Created order ${orderData.order_number}`);
      setShowCreateModal(false);
      setNewCustName("");
      setNewCustPhone("");
      setNewAddress("");
      setNewItemsText("");
      setNewTotal("");
      fetchOrders();
    } catch (err: any) {
      toast.error(err.message || "Failed to create manual order");
    }
  };

  // Filtered orders
  const filteredOrders = allOrders.filter((order) => {
    if (activeTab === "ready") {
      if (!isReadyForDispatch(order)) return false;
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
      <div className="adm-stagger space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="font-serif text-2xl font-bold tracking-tight text-neutral-100 sm:text-3xl">
              Order Management
            </h1>
            <p className="mt-1 text-xs text-neutral-400">
              Track lifecycle, delivery fulfillment, and WhatsApp communication
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => fetchOrders()}
              disabled={isLoading}
              className="flex items-center gap-1.5 rounded-xl border border-neutral-800 bg-neutral-900/80 px-3.5 py-2 text-xs font-medium text-neutral-300 hover:border-amber-500/30 hover:text-amber-300 transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            <button
              onClick={() => setShowCreateModal(true)}
              className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-gold-foreground hover:bg-amber-400 transition-colors shadow-sm"
            >
              <Plus className="h-4 w-4" />
              <span>Create Manual Order</span>
            </button>
          </div>
        </div>

        {/* Which list is showing. It is picked from the sidebar: Orders ▸ Received / Ready / Handed over ... */}
        {(() => {
          const def = STATUS_TABS.find((t) => t.value === activeTab) ?? STATUS_TABS[0];
          const count =
            activeTab === "all"
              ? orders.length
              : activeTab === "ready"
                ? orders.filter(isReadyForDispatch).length
                : orders.filter((o) => o.status === activeTab).length;
          return (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-neutral-800 pb-3">
              <h2 className="font-serif text-lg font-semibold text-neutral-100">{def.label}</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  activeTab === "ready" && count > 0 ? "bg-[#059669] text-white" : "bg-neutral-800 text-neutral-300"
                }`}
              >
                {hasMore && activeTab === "all" ? `${count}+` : count} {count === 1 ? "order" : "orders"}
              </span>
            </div>
          );
        })()}

        {/* Search & Filter Bar */}
        <div className="flex flex-col gap-3 rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute top-2.5 left-3 h-4 w-4 text-neutral-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by order # (e.g. MTH-1001), customer name, or phone..."
              className="w-full rounded-xl border border-neutral-800 bg-neutral-950/80 py-2 pr-4 pl-9 text-xs text-neutral-200 placeholder-neutral-600 focus:border-amber-500/50 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              className="rounded-xl border border-neutral-800 bg-neutral-950/80 px-3 py-2 text-xs text-neutral-300 focus:outline-none"
            >
              <option value="all">All Payments</option>
              <option value="unpaid">To collect</option>
              <option value="paid">Paid</option>
            </select>

            <select
              value={deliveryFilter}
              onChange={(e) => setDeliveryFilter(e.target.value)}
              className="rounded-xl border border-neutral-800 bg-neutral-950/80 px-3 py-2 text-xs text-neutral-300 focus:outline-none"
            >
              <option value="all">All Deliveries</option>
              <option value="delivery">Delivery</option>
              <option value="pickup">Pickup</option>
            </select>
          </div>
        </div>

        {/* Orders Table */}
        <div className="adm-panel overflow-hidden rounded-2xl border border-neutral-800/80 bg-neutral-900/50 backdrop-blur">
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-left text-xs">
              <thead className="border-b border-neutral-800 bg-neutral-900/80 text-[11px] uppercase tracking-wider text-neutral-400">
                <tr>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Order</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Customer</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Contact</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Items</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Kitchen notes</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Fulfilment</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Prep time</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Total</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Payment status</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Payment mode</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Food status</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold">Items prepared</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold text-center">WhatsApp</th>
                  <th className="whitespace-nowrap py-2.5 px-3 font-semibold text-center">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/60">
                {isLoading ? (
                  <tr>
                    <td colSpan={14} className="py-12 text-center text-neutral-500">
                      Loading orders...
                    </td>
                  </tr>
                ) : filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={14} className="py-12 text-center text-neutral-500">
                      No matching orders found.
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((order) => {
                    const cleanPhone = order.customer_phone?.replace(/[^0-9]/g, "");
                    const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
                      `Hello ${order.customer_name}, about your Mithara order ${order.order_number} (${STATUS_LABEL[order.status]}).`
                    )}`;

                    const ready = isReadyForDispatch(order);

                    return (
                      <tr
                        key={order.id}
                        className={`cursor-pointer transition-colors ${
                          ready ? "bg-[#10b981]/10 hover:bg-[#10b981]/15" : "hover:bg-neutral-800/30"
                        }`}
                        onClick={() => setSelectedOrder(order)}
                      >
                        <td className="relative whitespace-nowrap py-3 px-3">
                          {ready && <span className="absolute inset-y-0 left-0 w-1 bg-[#10b981]" aria-hidden="true" />}
                          <div className="font-mono font-bold text-amber-300">
                            {order.order_number}
                          </div>
                          <div className="text-[10px] text-neutral-500">
                            {new Date(order.created_at).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </div>
                        </td>

                        <td className="whitespace-nowrap py-3 px-3">
                          <div className="font-medium text-neutral-200">
                            {order.customer_name}
                          </div>
                        </td>

                        <td className="whitespace-nowrap py-3 px-3 text-neutral-300">
                          {order.customer_phone || <span className="text-neutral-600">—</span>}
                        </td>

                        <td className="py-3 px-3 text-neutral-300">
                          <div className="w-64">
                            <ItemsCell order={order} />
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <div className="w-56">
                            <NotesCell order={order} />
                          </div>
                        </td>

                        <td className="whitespace-nowrap py-3 px-3 min-w-[9rem]">
                          <FulfilmentCell order={order} />
                        </td>

                        <td className="whitespace-nowrap py-3 px-3 min-w-[9rem]">
                          <PrepTimeCell order={order} now={now} />
                        </td>

                        <td className="whitespace-nowrap py-3 px-3">
                          {(() => {
                            const outcome = returnOutcomeOf(order, returnMap[order.id]);
                            return (
                              <>
                                <span className={`font-serif font-bold ${outcome ? "text-neutral-500 line-through decoration-neutral-600" : "text-neutral-100"}`}>
                                  {formatINR(order.total_inr)}
                                </span>
                                {outcome && (
                                  <div className="font-serif text-xs font-bold text-neutral-100">Net {formatINR(outcome.netInr)}</div>
                                )}
                              </>
                            );
                          })()}
                        </td>

                        <td className="whitespace-nowrap py-3 px-3">
                          {(() => {
                            const pay = paymentSummary(order);
                            const outcome = returnOutcomeOf(order, returnMap[order.id]);
                            // Status only: paid or not. HOW it is paid is in the next column.
                            const cx = cancelledPaymentChip(order, cancelMap[order.id]);
                            const label = cx ? cx.label : outcome ? outcome.paymentLabel : pay.tone === "paid" ? "Paid" : pay.label;
                            return (
                              <>
                                <span
                                  className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${cx ? (cx.tone === "danger" ? TONE.danger : TONE.neutral) : outcome ? OUTCOME_CLASS[outcome.tone] : PAYMENT_TONE_CLASS[pay.tone]}`}
                                >
                                  {label}
                                </span>
                                {outcome && <div className="mt-1 text-[10px] text-neutral-500">{outcome.paymentDetail}</div>}
                              </>
                            );
                          })()}
                        </td>

                        <td className="whitespace-nowrap py-3 px-3">
                          {(() => {
                            const mode = paymentModeOf(order);
                            return (
                              <>
                                <div className="font-medium text-neutral-200">{mode.label}</div>
                                <div className="flex items-center gap-1.5 text-[11px] text-neutral-500">
                                  <span>{mode.detail}</span>
                                  {order.payment_mode === "demo" && order.payment_method !== "cash" && <DemoBadge />}
                                </div>
                              </>
                            );
                          })()}
                        </td>

                        <td className="whitespace-nowrap py-3 px-3">
                          {(() => {
                            const outcome = returnOutcomeOf(order, returnMap[order.id]);
                            const food = foodStatusOf(order, now);
                            return (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${outcome ? OUTCOME_CLASS[outcome.tone] : food.className}`}
                              >
                                {!outcome && ready && <PackageCheck className="h-3 w-3" aria-hidden="true" />}
                                {outcome ? outcome.statusLabel : food.label}
                              </span>
                            );
                          })()}
                          {returnBadgesOf(returnMap[order.id]).length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {returnBadgesOf(returnMap[order.id]).map((b) => (
                                <span
                                  key={b.label}
                                  className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${RETURN_BADGE_CLASS[b.tone]}`}
                                >
                                  {b.label}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>

                        <td className="whitespace-nowrap py-3 px-3 min-w-[9rem]">
                          <KitchenProgressCell order={order} />
                        </td>

                        <td className="py-3 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-center">
                            <WhatsAppButton href={waUrl} size="sm" />
                          </div>
                        </td>

                        <td className="py-3 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => setSelectedOrder(order)}
                            title="View complete order details"
                            aria-label="View complete order details"
                            className="rounded-lg p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-amber-300"
                          >
                            <Eye className="h-4 w-4" />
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
            <div className="flex flex-col items-center gap-2 border-t border-neutral-800 px-4 py-4 text-xs text-neutral-400 sm:flex-row sm:justify-between">
              <span>
                {hasMore
                  ? `Showing the ${orders.length} most recent orders. Older orders are kept — load them below, or search to find any order.`
                  : `All ${orders.length} orders loaded.`}
              </span>
              {hasMore && (
                <button
                  onClick={loadOlder}
                  disabled={loadingMore}
                  className="rounded-xl border border-neutral-700 px-4 py-2 font-semibold text-neutral-200 transition-colors hover:bg-neutral-800 disabled:opacity-50"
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
          const foodLabel = outcome ? outcome.statusLabel : food.label;
          const foodClass = outcome ? OUTCOME_CLASS[outcome.tone] : food.className;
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
                    ? `Out for delivery${o.out_for_delivery_by_name ? ` · ${o.out_for_delivery_by_name}` : ""}`
                    : "Ready · waiting for a delivery person";
              return (
                <section className="rounded-2xl border border-neutral-800 bg-neutral-950/60 p-4">
                  <p className="text-sm font-semibold text-neutral-100">{where}</p>
                  <p className="mt-0.5 text-xs text-neutral-400">
                    {paid ? "Paid · nothing to collect." : `Collect ${formatINR(o.total_inr)} at the door.`} The delivery person hands it over.
                  </p>
                </section>
              );
            }
            if (o.status === "new" && !home && paid) {
              return (
                <section className="space-y-3 rounded-2xl border border-neutral-800 bg-neutral-950/60 p-4">
                  <div>
                    <p className="text-sm font-semibold text-neutral-100">{o.is_exchange ? "Exchange order" : "Paid · nothing to collect"}</p>
                    {o.is_exchange && <p className="text-xs text-neutral-400">Settle the price difference, then hand over.</p>}
                  </div>
                  {canHandOver(o) ? (
                    <button
                      disabled={isUpdatingOrder}
                      onClick={() => (o.is_exchange ? void openExchangeFinish(o) : ask({ kind: "handover_paid", order: o }))}
                      className="w-full rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-gold-foreground shadow-md shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-60"
                    >
                      {o.is_exchange ? "Complete exchange" : "Mark handed over"}
                    </button>
                  ) : (
                    <p className="text-xs text-neutral-400">Waiting for the kitchen to mark it ready.</p>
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
                <section className="space-y-3 rounded-2xl border border-neutral-800 bg-neutral-950/60 p-4">
                  <p className="text-sm font-semibold text-neutral-100">
                    Collect {formatINR(o.total_inr)}
                    {readyNow ? " at hand over" : ""}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      disabled={isUpdatingOrder}
                      onClick={() => ask({ kind, order: o, via: "cash" })}
                      className="rounded-xl bg-amber-500 px-3 py-2.5 text-sm font-bold text-gold-foreground shadow-md shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-60"
                    >
                      {readyNow ? "Cash & hand over" : "Record cash"}
                    </button>
                    <button
                      disabled={isUpdatingOrder}
                      onClick={() => ask({ kind, order: o, via: "upi" })}
                      className="rounded-xl bg-amber-500 px-3 py-2.5 text-sm font-bold text-gold-foreground shadow-md shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-60"
                    >
                      {readyNow ? "UPI & hand over" : "Record UPI"}
                    </button>
                  </div>
                  {!readyNow && (
                    <p className="text-xs text-neutral-400">Not ready yet. Recording the payment keeps the order in the kitchen until you hand it over.</p>
                  )}
                </section>
              );
            }
            if (o.status === "completed") {
              const showReturns = paid && canRefund && !o.is_replacement && !o.is_exchange;
              if (!outcome && !showReturns) return null;
              return (
                <section className="space-y-3 rounded-2xl border border-neutral-800 bg-neutral-950/60 p-4">
                  {outcome && (
                    <p className="text-sm text-neutral-200">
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
                <section className="rounded-2xl border border-neutral-800 bg-neutral-950/60 p-4">
                  <p className="text-sm text-neutral-300">The customer is still paying online. It becomes an order once payment goes through.</p>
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
                <section className="space-y-3 rounded-2xl border border-neutral-800 bg-neutral-950/60 p-4">
                  <div>
                    <p className="text-sm font-semibold text-neutral-100">
                      Cancelled{cancel ? ` · ${CANCEL_REASON_LABEL[cancel.reason]}` : ""}
                    </p>
                    {cancel?.note && <p className="mt-0.5 text-sm text-neutral-300">{cancel.note}</p>}
                    <p className="mt-0.5 text-xs text-neutral-400">
                      {cancel
                        ? `${cancel.cancelled_by_name ? `By ${cancel.cancelled_by_name} · ` : ""}${fmtDateTime(cancel.cancelled_at)}`
                        : "Cancelled before reasons were recorded."}
                      {cancel?.food_made ? " · Food was already made, not returned to stock." : ""}
                    </p>
                  </div>
                  {paid ? (
                    refundDone ? (
                      <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 px-3 py-2 text-sm text-neutral-200">
                        Refunded {money}
                        {cancel?.refund_method ? ` by ${REFUND_METHOD_LABEL[cancel.refund_method]}` : ""}
                        {cancel?.refund_reference ? ` · Ref ${cancel.refund_reference}` : ""}
                        <span className="block text-xs text-neutral-400">
                          {cancel?.refund_paid_by_name ? `By ${cancel.refund_paid_by_name} · ` : ""}
                          {cancel?.refund_paid_at ? fmtDateTime(cancel.refund_paid_at) : ""}
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2">
                        <p className="text-sm text-rose-200">
                          {cancel ? `Refund due: ${money}. Not paid back yet.` : `Refund not recorded. ${money} was paid.`}
                        </p>
                        {canRefund && (
                          <button
                            disabled={isUpdatingOrder}
                            onClick={() => setRefundTarget(o)}
                            className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-gold-foreground hover:bg-amber-400 disabled:opacity-60"
                          >
                            Record refund
                          </button>
                        )}
                      </div>
                    )
                  ) : (
                    <p className="text-xs text-neutral-400">Nothing was paid, so there is no refund.</p>
                  )}
                  <a
                    href={`https://wa.me/${o.customer_phone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(waText)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-300 hover:border-neutral-600 hover:text-neutral-100"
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
            <div className="adm-modal relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-neutral-800 bg-neutral-900 p-6 text-neutral-200 shadow-2xl">
              {/* Header: what order it is, when it came in, and where it stands */}
              <div className="mb-4 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xl font-bold text-amber-300">{o.order_number}</span>
                    <span className="rounded-full border border-neutral-700 bg-neutral-800/60 px-2 py-0.5 text-xs font-semibold text-neutral-300">
                      {o.delivery_type === "pickup" ? "Pickup" : "Delivery"}
                    </span>
                    {o.is_exchange && (
                      <span className="rounded-full border border-neutral-700 bg-neutral-800/60 px-2 py-0.5 text-xs font-semibold text-neutral-300">Exchange</span>
                    )}
                    {o.is_replacement && (
                      <span className="rounded-full border border-neutral-700 bg-neutral-800/60 px-2 py-0.5 text-xs font-semibold text-neutral-300">Replacement</span>
                    )}
                    {o.payment_mode === "demo" && o.payment_method !== "cash" && <DemoBadge />}
                  </div>
                  <p className="mt-1 text-xs text-neutral-400">Placed {fmtDateTime(o.created_at)}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${foodClass}`}>{foodLabel}</span>
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                        cx ? (cx.tone === "danger" ? TONE.danger : TONE.neutral) : outcome ? OUTCOME_CLASS[outcome.tone] : PAYMENT_TONE_CLASS[pay.tone]
                      }`}
                    >
                      {cx ? cx.label : outcome ? outcome.paymentLabel : pay.label}
                    </span>
                    {badges.map((b) => (
                      <span
                        key={b.label}
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${RETURN_BADGE_CLASS[b.tone]}`}
                      >
                        {b.label}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  aria-label="Close"
                  className="-mr-2 -mt-1 shrink-0 rounded-lg p-2 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-4">
                {/* Next step */}
                {nextStep}

                {/* Who, and where to */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <DetailCard
                    title="Customer"
                    right={<WhatsAppButton href={`https://wa.me/${o.customer_phone.replace(/[^0-9]/g, "")}`} size="sm" />}
                  >
                    <p className="text-sm font-semibold text-neutral-100">{o.customer_name}</p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-neutral-300">
                      <Phone className="h-3.5 w-3.5 text-neutral-400" aria-hidden="true" />
                      {o.customer_phone}
                    </p>
                    {o.customer_email && <p className="mt-0.5 break-all text-xs text-neutral-400">{o.customer_email}</p>}
                  </DetailCard>

                  <DetailCard title={o.delivery_type === "pickup" ? "Pickup" : "Delivery"}>
                    {o.delivery_type === "pickup" ? (
                      <p className="text-sm text-neutral-200">Collect from the Mithara kitchen</p>
                    ) : addr ? (
                      <div className="space-y-1 text-sm">
                        {addr.label && <p className="font-medium text-neutral-100">{addr.label}</p>}
                        <p className="text-neutral-300">{addrLine || "No address recorded"}</p>
                        {addr.instructions && <p className="text-xs text-neutral-400">Instructions: {addr.instructions}</p>}
                      </div>
                    ) : (
                      <p className="text-sm text-neutral-500">No address recorded</p>
                    )}
                    {home &&
                      (o.out_for_delivery_by_name || o.out_for_delivery_at || o.delivered_at ? (
                        <div className="mt-3 border-t border-neutral-800 pt-2">
                          {o.out_for_delivery_by_name && <DetailRow label="Delivery person">{o.out_for_delivery_by_name}</DetailRow>}
                          {o.out_for_delivery_at && <DetailRow label="Left at">{fmtDateTime(o.out_for_delivery_at)}</DetailRow>}
                          {o.delivered_at && <DetailRow label="Delivered at">{fmtDateTime(o.delivered_at)}</DetailRow>}
                        </div>
                      ) : o.status === "new" ? (
                        <p className="mt-3 border-t border-neutral-800 pt-2 text-xs text-neutral-400">No delivery person yet</p>
                      ) : null)}
                  </DetailCard>
                </div>

                {/* What was ordered, with the bill right under it */}
                <DetailCard title="Items" right={<span className="text-xs text-neutral-500">{totalQty} in total</span>}>
                  <div className="divide-y divide-neutral-800/80">
                    {o.order_items?.map((item) => (
                      <div key={item.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="text-neutral-100">
                            <span className="font-medium">{item.name}</span>
                            {item.variant && <span className="text-neutral-400"> ({item.variant})</span>}
                            <span className="text-neutral-300"> × {item.qty}</span>
                          </p>
                          {item.note && (
                            <p className="mt-0.5 border-l-2 border-neutral-600 pl-2 text-xs text-neutral-200">Note: {item.note}</p>
                          )}
                        </div>
                        <span className="shrink-0 tabular-nums text-neutral-200">{formatINR(item.unit_price * item.qty)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 space-y-1 border-t border-neutral-800 pt-2 text-sm">
                    <div className="flex justify-between text-neutral-400">
                      <span>Subtotal</span>
                      <span className="tabular-nums text-neutral-200">{formatINR(o.subtotal_inr)}</span>
                    </div>
                    <div className="flex justify-between text-neutral-400">
                      <span>{o.delivery_type === "pickup" ? "Pickup" : "Delivery"}</span>
                      <span className={`tabular-nums ${o.delivery_fee_inr > 0 ? "text-neutral-200" : "text-emerald-300"}`}>
                        {o.delivery_fee_inr > 0 ? formatINR(o.delivery_fee_inr) : "Free"}
                      </span>
                    </div>
                    {(o.tax_inr ?? 0) > 0 && (
                      <div className="flex justify-between text-neutral-400">
                        <span>
                          {o.tax_label || "Tax"}
                          {o.tax_rate ? ` (${o.tax_rate}%)` : ""}
                          {o.tax_inclusive ? " · included" : ""}
                        </span>
                        <span className="tabular-nums text-neutral-200">{formatINR(o.tax_inr ?? 0)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-dashed border-neutral-800 pt-2 font-semibold text-neutral-100">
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
                        {eta && <span className={isDelayed(o, now) ? " font-semibold text-rose-300" : " text-neutral-400"}> · {eta}</span>}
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
                  <p className="text-sm text-neutral-200">
                    {paid
                      ? `${o.paid_via ? PAID_VIA_LABEL[o.paid_via] : pay.detail}${o.paid_at ? ` · ${fmtDateTime(o.paid_at)}` : ""}`
                      : o.payment_method === "cash"
                        ? "Pays at hand over"
                        : "Paying online"}
                  </p>
                  {paid && o.status !== "cancelled" && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-xs">
                      <span className="text-neutral-400">
                        Invoice{" "}
                        {inv ? (
                          <span className="font-mono font-bold text-neutral-100">
                            {inv.invoice_number}
                            {inv.is_test ? " (test)" : ""}
                          </span>
                        ) : (
                          <span className="text-neutral-500">is being created…</span>
                        )}
                      </span>
                      {inv && (
                        <a
                          href={invoiceHref(inv.id)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-neutral-800 px-2.5 py-1 font-medium text-neutral-300 hover:border-amber-500/40 hover:text-amber-300"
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
                      className="mt-3 text-xs font-medium text-neutral-500 hover:text-neutral-300 disabled:opacity-60"
                    >
                      Undo payment
                    </button>
                  )}
                </DetailCard>

                {/* Notes: the customer's, and our own */}
                <DetailCard title="Notes">
                  {note && (
                    <div className="mb-3">
                      <p className="flex items-center gap-1.5 text-xs text-neutral-400">
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        Customer&apos;s note
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-neutral-100">{note}</p>
                    </div>
                  )}
                  <label htmlFor="order-staff-note" className="text-xs text-neutral-400">
                    Staff note
                  </label>
                  <div className="mt-1 flex gap-2">
                    <input
                      id="order-staff-note"
                      type="text"
                      value={adminNoteInput}
                      onChange={(e) => setAdminNoteInput(e.target.value)}
                      placeholder="e.g. VIP customer, extra pistachios"
                      className="flex-1 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-neutral-200 focus:border-amber-500 focus:outline-none"
                    />
                    <button
                      onClick={handleSaveAdminNote}
                      className="rounded-xl border border-amber-500/30 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/30"
                    >
                      Save
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-neutral-500">Shown on the Kitchen screen and KOT.</p>
                </DetailCard>

                {/* Same place on every order: cancel / restore / undo hand over */}
                {canReverse && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-800 pt-3">
                    {o.status === "cancelled" ? (
                      <button
                        disabled={isUpdatingOrder}
                        onClick={() => ask({ kind: "restore", order: o })}
                        className="text-xs font-semibold text-neutral-200 hover:text-neutral-100 disabled:opacity-60"
                      >
                        Restore order
                      </button>
                    ) : (
                      <button
                        disabled={isUpdatingOrder}
                        onClick={() => ask({ kind: "cancel", order: o })}
                        className="text-xs font-semibold text-rose-300 hover:text-rose-200 disabled:opacity-60"
                      >
                        Cancel order
                      </button>
                    )}
                    {o.status === "completed" && (
                      <button
                        disabled={isUpdatingOrder}
                        onClick={() => ask({ kind: "undo_handover", order: o })}
                        className="text-xs font-medium text-neutral-400 hover:text-neutral-200 disabled:opacity-60"
                      >
                        Undo hand over
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </ModalBackdrop>
          );
        })()}

        {/* Manual Order Creation Modal */}
        {showCreateModal && (
          <ModalBackdrop onClose={() => setShowCreateModal(false)}>
            <div className="adm-modal relative w-full max-w-lg rounded-3xl border border-neutral-800 bg-neutral-900 p-6 text-neutral-200 shadow-2xl">

              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-serif text-xl font-bold text-neutral-100">
                    Create Manual Phone / Walk-in Order
                  </h2>
                  <p className="mt-1 text-xs text-neutral-400">
                    Log an offline order into the Mithara system
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  aria-label="Close"
                  className="-mr-2 -mt-1 shrink-0 rounded-lg p-2 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleCreateManualOrder} className="mt-6 space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-neutral-300">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    value={newCustName}
                    onChange={(e) => setNewCustName(e.target.value)}
                    required
                    placeholder="e.g. Priya Sharma"
                    className="w-full rounded-xl border border-neutral-800 bg-neutral-950 p-2.5 text-xs text-neutral-200 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-neutral-300">
                    Customer Phone (WhatsApp) *
                  </label>
                  <input
                    type="text"
                    value={newCustPhone}
                    onChange={(e) => setNewCustPhone(e.target.value)}
                    required
                    placeholder="e.g. +91 98765 43210"
                    className="w-full rounded-xl border border-neutral-800 bg-neutral-950 p-2.5 text-xs text-neutral-200 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-neutral-300">
                      Type
                    </label>
                    <select
                      value={newDeliveryType}
                      onChange={(e) => setNewDeliveryType(e.target.value as DeliveryType)}
                      className="w-full rounded-xl border border-neutral-800 bg-neutral-950 p-2.5 text-xs text-neutral-200 focus:outline-none"
                    >
                      <option value="delivery">Delivery</option>
                      <option value="pickup">Pickup</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-neutral-300">
                      Total INR (₹) *
                    </label>
                    <input
                      type="number"
                      value={newTotal}
                      onChange={(e) => setNewTotal(e.target.value)}
                      required
                      placeholder="e.g. 1150"
                      className="w-full rounded-xl border border-neutral-800 bg-neutral-950 p-2.5 text-xs text-neutral-200 focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-neutral-300">
                    Items & Notes
                  </label>
                  <textarea
                    rows={2}
                    value={newItemsText}
                    onChange={(e) => setNewItemsText(e.target.value)}
                    placeholder="e.g. 1x Classic Kunafa, 1x 12pc Pistachio Square"
                    className="w-full rounded-xl border border-neutral-800 bg-neutral-950 p-2.5 text-xs text-neutral-200 focus:outline-none focus:border-amber-500"
                  />
                </div>

                {newDeliveryType === "delivery" && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-neutral-300">
                      Delivery Address
                    </label>
                    <textarea
                      rows={2}
                      value={newAddress}
                      onChange={(e) => setNewAddress(e.target.value)}
                      placeholder="e.g. Flat 402, Sunshine Heights, Bandra West"
                      className="w-full rounded-xl border border-neutral-800 bg-neutral-950 p-2.5 text-xs text-neutral-200 focus:outline-none focus:border-amber-500"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full rounded-xl bg-amber-500 py-3 text-xs font-bold text-gold-foreground hover:bg-amber-400 transition-colors shadow"
                >
                  Confirm & Save Order
                </button>
              </form>
            </div>
          </ModalBackdrop>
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
