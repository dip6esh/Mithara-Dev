import { useNow } from "../../hooks/useNow";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, ChefHat, Clock, Loader2, MapPin, PackageCheck, Phone, Timer, Undo2, Wallet } from "lucide-react";
import { EmptyState, LOADING_TEXT, MODAL_BODY, MODAL_CARD, ModalHeader, PageHeader, RefreshButton, StatusChip, btn } from "../../components/admin/ui";
import { toast } from "sonner";
import { playLateOrderSound } from "../../lib/orderSound";
import { useAuth } from "../../lib/auth";
import { supabase } from "../../lib/supabase";
import {
  DELIVERIES_CACHE_KEY,
  DELIVERY_BALANCE_CACHE_KEY,
  DELIVERY_CASH_CACHE_KEY,
  DELIVERY_PICKUPS_CACHE_KEY,
  cacheGet,
  cacheSet,
  hasCache,
  myDeliveriesKey,
  myPickupsKey,
  useCachedState,
} from "../../lib/adminCache";
import { useTablesRealtime } from "../../hooks/useAdminOrders";
import { formatINR } from "../../lib/enquiry";
import { PAID_VIA_LABEL } from "../../lib/orderFlow";
import { describeAction, type PendingAction } from "../../lib/orderActions";
import { NOT_READY_MESSAGE, canHandOver, etaLabel, formatAge, isAccepted, minutesSince } from "../../lib/kitchen";
import { ConfirmDialog } from "../../components/admin/ConfirmDialog";
import { TabPills } from "../../components/admin/TabPills";
import { canAccess } from "../../lib/roles";
import { withSortedItems } from "../../lib/orderItems";
import { ModalBackdrop } from "../../components/ModalBackdrop";
import { ExchangeFinishDialog } from "../../components/admin/ExchangeFinishDialog";
import { fetchMyCashBalance, setUpiDestination, type MyCashBalance } from "../../lib/cashSettlement";
import {
  DOOR_REFUND_OPTIONS,
  REASON_LABEL,
  REFUND_TONE_CLASS,
  completePickup,
  fetchMyPickupHistory,
  fetchMyRefundBalance,
  fetchPickupData,
  refundStatusOf,
  type DoorRefundSource,
  type PickupHistoryRow,
  type PickupData,
  type ExchangeJob,
  type PickupTask,
  type RefundBalance,
} from "../../lib/returns";
import {
  RANGE_LABEL,
  deliveredAtOf,
  fetchDeliveryRecords,
  fetchDeliveriesBoard,
  fmtTime,
  formatDuration,
  rangeStart,
  statsFor,
  tripMs,
  type RangeKey,
} from "../../lib/deliveryStats";
import type { Order, PaidVia } from "../../lib/types";

/** Which list of the Deliveries page is showing, chosen with the pills at the top of the page (?tab=...). */
type DeliveryTab = "coming" | "ready" | "road" | "pickups" | "done";
const DELIVERY_TABS: readonly DeliveryTab[] = ["coming", "ready", "road", "pickups", "done"];

export const Route = createFileRoute("/admin/deliveries")({
  validateSearch: (search: Record<string, unknown>): { tab?: DeliveryTab } => ({
    tab: DELIVERY_TABS.includes(search.tab as DeliveryTab) ? (search.tab as DeliveryTab) : undefined,
  }),
  head: () => ({ meta: [{ title: "Deliveries — Mithara Admin" }] }),
  component: DeliveriesPage,
});

/** One printable line for the delivery address. */
function addressLines(o: Order): string[] {
  const a = o.address_snapshot ?? {};
  const line1 = [a.flat, a.building].filter(Boolean).join(", ");
  const line2 = [a.street, a.area].filter(Boolean).join(", ");
  const line3 = [a.city, a.pincode].filter(Boolean).join(" ");
  return [line1, line2, line3].filter(Boolean);
}

function DeliveriesPage() {
  // Shown instantly from the last visit (or the sign-in warm-up) while a quiet refresh brings it up to date.
  const [orders, setOrders] = useCachedState<Order[]>(DELIVERIES_CACHE_KEY, []);
  const [loading, setLoading] = useState(() => !hasCache(DELIVERIES_CACHE_KEY));
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  // Ticks every 30 s and at the exact moment an order's ready time passes ("Delayed by" appears on time).
  const now = useNow(orders.map((o) => o.ready_by));
  // Return pickups, replacements waiting for their old item, and what refunds this person has paid out of pocket.
  const [pickups, setPickups] = useCachedState<PickupData>(DELIVERY_PICKUPS_CACHE_KEY, { tasks: [], replacement_pickups: [], exchanges: [] });
  const [exFinish, setExFinish] = useState<{ order: Order; job: ExchangeJob } | null>(null);
  const [balance, setBalance] = useCachedState<RefundBalance | null>(DELIVERY_BALANCE_CACHE_KEY, null);
  const [cashBalance, setCashBalance] = useCachedState<MyCashBalance | null>(DELIVERY_CASH_CACHE_KEY, null);
  // False until the first answer is back: an empty balance before that only means "not loaded yet", so the
  // "not switched on" notice must wait (it used to flash on screen for a moment).
  const [cashChecked, setCashChecked] = useState(() => hasCache(DELIVERY_CASH_CACHE_KEY));
  // A UPI payment at the door: asks first whether it went to the shop QR or to the rider's own UPI.
  const [upiAsk, setUpiAsk] = useState<Order | null>(null);
  const [upiInto, setUpiInto] = useState<"shop_upi" | "personal_upi">("shop_upi");
  const [pickupDlg, setPickupDlg] = useState<PickupTask | null>(null);
  const [repConfirm, setRepConfirm] = useState<Order | null>(null);
  const [collectOld, setCollectOld] = useState<Record<string, boolean>>({});

  // Orders: two small queries run at the same time (every open home delivery, and only the few most recently
  // handed over), instead of one big query for everything.
  const lastOrdersLoad = useRef(0);
  const loadOrders = useCallback(
    async (silent = true) => {
      if (!silent) setLoading(true);
      lastOrdersLoad.current = Date.now();
      const { rows: fetched, error } = await fetchDeliveriesBoard();
      if (error) {
        console.error("Deliveries load error:", error);
        if (!silent) toast.error("Could not load deliveries");
      } else {
        // Home delivery only: store-pickup orders never belong on this page.
        setOrders(withSortedItems(fetched.filter((o) => o.delivery_type === "delivery")));
      }
      setLoading(false);
    },
    [setOrders],
  );

  // Pickup jobs and refund balance (quietly empty if refunds step 2 is not installed yet).
  const loadPickups = useCallback(async () => {
    const [pk, bal, cash] = await Promise.all([fetchPickupData(), fetchMyRefundBalance(), fetchMyCashBalance()]);
    setPickups(pk);
    setBalance(bal);
    setCashBalance(cash);
    setCashChecked(true);
  }, [setPickups, setBalance, setCashBalance]);

  // Both run at once, so the orders never wait for the pickup / refund lookups.
  const load = useCallback(
    async (silent = true) => {
      await Promise.all([loadOrders(silent), loadPickups()]);
    },
    [loadOrders, loadPickups],
  );

  useEffect(() => {
    void load(hasCache(DELIVERIES_CACHE_KEY));
  }, [load]);

  // Live order changes are applied straight to the list (the same way the Kitchen board works), so an accept,
  // a start or a ready from the kitchen shows up at once. No refetch, no waiting.
  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const loadOne = useCallback(
    async (id: string, retry = true) => {
      const { data } = await supabase
        .from("orders")
        .select("*, order_items(*)")
        .eq("id", id)
        .eq("delivery_type", "delivery")
        .in("status", ["new", "completed"])
        .maybeSingle();
      if (!data) return;
      const row = withSortedItems([data as Order])[0];
      setOrders((prev) => (prev.some((o) => o.id === row.id) ? prev.map((o) => (o.id === row.id ? row : o)) : [...prev, row]));
      // Orders typed in by hand are saved first and their items a moment later: look once more.
      if (retry && !(row.order_items && row.order_items.length)) setTimeout(() => void loadOne(id, false), 2000);
    },
    [setOrders],
  );
  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel(`admin-deliveries-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, (payload) => {
          if (payload.eventType === "DELETE") {
            const id = (payload.old as { id?: string })?.id;
            if (id) setOrders((prev) => prev.filter((o) => o.id !== id));
            return;
          }
          const row = payload.new as Order;
          const relevant = row.delivery_type === "delivery" && (row.status === "new" || row.status === "completed");
          if (!relevant) {
            // Cancelled while it was on this list: say so, instead of the order just disappearing. A delivery person
            // who already took it is told to bring it back.
            if (row.status === "cancelled") {
              const known = ordersRef.current.find((o) => o.id === row.id);
              if (known && isAccepted(known)) {
                if (known.out_for_delivery_by) {
                  toast.error(`Order ${known.order_number} was cancelled. Bring it back. Nothing to collect.`, { duration: 20_000 });
                  playLateOrderSound();
                } else {
                  toast(`Order ${known.order_number} was cancelled.`);
                }
              }
            }
            setOrders((prev) => (prev.some((o) => o.id === row.id) ? prev.filter((o) => o.id !== row.id) : prev));
            return;
          }
          if (ordersRef.current.some((o) => o.id === row.id)) {
            // Known order: patch its fields, keep the items we already loaded.
            setOrders((prev) => prev.map((o) => (o.id === row.id ? { ...o, ...row, order_items: o.order_items } : o)));
          } else {
            void loadOne(row.id);
          }
        })
        .subscribe();
    } catch {
      /* the refresh below still keeps the page up to date */
    }
    return () => {
      if (channel) void supabase.removeChannel(channel);
    };
  }, [setOrders, loadOne]);

  // Returns, refunds and credit notes live in their own tables: refresh when one changes. This also refreshes
  // the page when the tab comes back into view, and every 45 s as a fallback if live updates ever drop.
  // A return, refund or credit note only changes the pickup jobs and the refund balance, so only those reload. The
  // orders themselves already update live (above); they are re-fetched here only as a safety net when it has been
  // 40 s or more since the last fetch (the 45 s fallback, or coming back to the tab), not on every return change.
  useTablesRealtime(
    () => {
      void loadPickups();
      if (Date.now() - lastOrdersLoad.current > 40_000) void loadOrders(true);
    },
    ["order_returns", "order_refunds", "credit_notes", "cod_collections", "cod_settlements"],
    45_000,
  );
  // Only orders the kitchen has ACCEPTED are shown here (Preparing or Ready). A new order nobody has accepted yet
  // stays off this list, so delivery staff are never told it is "being prepared" before the kitchen has said so.
  // Ready orders first (they can go out now), then the oldest waiting.
  const open = useMemo(
    () =>
      orders
        .filter((o) => o.delivery_type === "delivery" && o.status === "new" && isAccepted(o))
        .sort((a, b) => {
          const ar = a.kitchen_status === "ready" ? 0 : 1;
          const br = b.kitchen_status === "ready" ? 0 : 1;
          return ar - br || a.created_at.localeCompare(b.created_at);
        }),
    [orders],
  );
  const done = useMemo(
    () =>
      orders
        .filter((o) => o.delivery_type === "delivery" && o.status === "completed")
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .slice(0, 15),
    [orders],
  );

  // "I'll deliver this": the delivery person takes a ready order; only then can they hand it over at the door.
  const { user, roles } = useAuth();
  const myId = user?.id ?? null;
  // Only people with the Delivery role can take an order and hand it over; managers and the owner only watch.
  const isDeliveryPerson = roles.includes("delivery");

  // The sidebar splits the work in the order a delivery person thinks about it:
  //   Coming up  = the kitchen accepted it, it is not ready yet (soonest first, so you can plan)
  //   Ready      = ready now and nobody has taken it
  //   On the road = taken, on the way (a delivery person sees only their own; the owner / manager see everyone's)
  const { tab: tabFromLink } = Route.useSearch();
  const tab: DeliveryTab = tabFromLink ?? "ready";
  const comingUp = useMemo(
    () =>
      open
        .filter((o) => o.kitchen_status !== "ready")
        .sort((a, b) => {
          // Orders with a ready time first (soonest), then the ones without, oldest first.
          const ar = a.ready_by ? new Date(a.ready_by).getTime() : Infinity;
          const br = b.ready_by ? new Date(b.ready_by).getTime() : Infinity;
          return ar - br || a.created_at.localeCompare(b.created_at);
        }),
    [open],
  );
  const readyNow = useMemo(() => open.filter((o) => o.kitchen_status === "ready" && !o.out_for_delivery_by), [open]);
  const onRoad = useMemo(
    () =>
      open
        .filter(
          (o) =>
            o.kitchen_status === "ready" && !!o.out_for_delivery_by && (!isDeliveryPerson || o.out_for_delivery_by === myId),
        )
        .sort((a, b) => (a.out_for_delivery_at ?? "").localeCompare(b.out_for_delivery_at ?? "")),
    [open, isDeliveryPerson, myId],
  );
  const shown = tab === "coming" ? comingUp : tab === "ready" ? readyNow : tab === "road" ? onRoad : [];
  const TAB_INFO: Record<DeliveryTab, { title: string }> = {
    coming: { title: "Coming up" },
    ready: { title: "Ready" },
    road: { title: "On the road" },
    pickups: { title: "Return pickups" },
    done: { title: "Done" },
  };
  const tabCount =
    tab === "coming" ? comingUp.length : tab === "ready" ? readyNow.length : tab === "road" ? onRoad.length : tab === "pickups" ? pickups.tasks.length : null;

  const takeOrder = async (order: Order) => {
    if (!myId) return;
    setBusy(true);
    try {
      const { data, error } = await supabase
        .from("orders")
        .update({ out_for_delivery_by: myId })
        .eq("id", order.id)
        .eq("status", "new")
        .eq("kitchen_status", "ready")
        .is("out_for_delivery_by", null)
        .select("id");
      if (error) throw error;
      if (!data || data.length === 0) {
        toast.error("Already taken by someone else");
      } else {
        toast.success(`${order.order_number} is yours`);
      }
      void load(true);
    } catch (err: any) {
      toast.error(err.message || "Could not take this order");
    } finally {
      setBusy(false);
    }
  };

  const releaseOrder = async (order: Order) => {
    setBusy(true);
    try {
      const { error } = await supabase.from("orders").update({ out_for_delivery_by: null }).eq("id", order.id).eq("status", "new");
      if (error) throw error;
      toast.success(`${order.order_number} is back in the queue`);
      void load(true);
    } catch (err: any) {
      toast.error(err.message || "Could not release this order");
    } finally {
      setBusy(false);
    }
  };

  const handOver = async (order: Order, via?: PaidVia, collectCaseId?: string) => {
    if (!canHandOver(order)) {
      toast.error(NOT_READY_MESSAGE);
      return;
    }
    if (order.out_for_delivery_by !== myId) {
      toast.error("Tap \"I'll deliver this\" first.");
      return;
    }
    setBusy(true);
    try {
      // A replacement that also collects the old item: record the pickup first.
      if (collectCaseId) await completePickup({ caseId: collectCaseId });
      const update: Record<string, unknown> = { status: "completed", updated_at: new Date().toISOString() };
      if (order.payment_status !== "paid") {
        update.payment_status = "paid";
        update.paid_via = via ?? "cash";
      }
      const { error } = await supabase.from("orders").update(update).eq("id", order.id);
      if (error) throw error;
      // The database has already noted the door payment (UPI starts as "shop UPI"); say so if it went to the rider's own UPI.
      let upiNote = "";
      if (order.payment_status !== "paid" && via === "upi" && upiInto === "personal_upi") {
        try {
          await setUpiDestination(order.id, "personal_upi");
        } catch (e) {
          upiNote = " (could not mark it as your own UPI. Tell the shop.)";
          console.error(e);
        }
      }
      toast.success(
        order.payment_status === "paid"
          ? "Order delivered"
          : `Delivered · ${PAID_VIA_LABEL[via ?? "cash"]} received${via === "upi" && upiInto === "personal_upi" ? " on your UPI" : ""}${upiNote}`,
      );
      setUpiInto("shop_upi");
      setPending(null);
      setRepConfirm(null);
      void load(true);
    } catch (err: any) {
      toast.error(err?.message || "Could not update the order");
    } finally {
      setBusy(false);
    }
  };

  const cashActive = !!cashBalance && (cashBalance.orders > 0 || cashBalance.refund_cash_deduct > 0 || cashBalance.refund_owed > 0);
  const baseCopy = pending ? describeAction(pending, undefined) : null;
  const copy =
    baseCopy && pending?.kind === "collect"
      ? {
          ...baseCopy,
          effects: [
            ...baseCopy.effects,
            pending.via === "cash"
              ? "The cash is added to what you hand in to the shop."
              : upiInto === "personal_upi"
                ? "This went to your own UPI, so you hand that amount to the shop when you settle up."
                : "This went to the shop’s UPI, so you owe nothing for it.",
          ],
        }
      : baseCopy;

  return (
    <div className="space-y-6">
      <PageHeader title="Deliveries">
        {/* Shortcuts. Rider cash (Payments) is also in the sidebar, with the number of riders still holding money. */}
        {canAccess(roles, "delivery-tracking") && (
          <Link to="/admin/delivery-tracking" className={btn.secondary}>
            <Timer className="h-4 w-4" aria-hidden="true" />
            <span>History</span>
          </Link>
        )}
        {canAccess(roles, "settle-up") && (
          <Link to="/admin/settle-up" className={btn.secondary}>
            <Wallet className="h-4 w-4" aria-hidden="true" />
            <span>Rider cash</span>
          </Link>
        )}
        <RefreshButton onClick={() => void load(false)} loading={loading} />
      </PageHeader>

      {/* Which list is showing: the same pills as Orders and Returns, with live counts. */}
      <TabPills
        to="/admin/deliveries"
        label="Delivery lists"
        active={tab}
        tabs={[
          { value: "coming", label: "Coming up", count: comingUp.length },
          { value: "ready", label: "Ready", count: readyNow.length, readyTone: true },
          { value: "road", label: "On the road", count: onRoad.length },
          { value: "pickups", label: "Return pickups", count: pickups.tasks.length },
          { value: "done", label: "Completed" },
        ]}
      />

      {cashChecked && !cashBalance && (roles.includes("owner") || roles.includes("manager")) && (
        <div className="rounded-2xl border border-border bg-muted/50 p-4 text-sm text-foreground">
          <p className="font-semibold">Cash settle-up is not switched on yet</p>
          <p className="mt-1 text-muted-foreground">
            In Supabase open <b>SQL Editor</b>, paste <code className="rounded bg-muted px-1 py-0.5 text-xs">supabase/migrations/035_cod_cash_settlement.sql</code> and press <b>Run</b>.
          </p>
        </div>
      )}

      {(tab === "ready" || tab === "road" || tab === "pickups" || tab === "done") && cashBalance && (
        <section className="rounded-3xl border border-border bg-card p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-foreground">Cash to hand in</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {cashBalance.orders > 0 || cashActive
              ? `From ${cashBalance.orders} order${cashBalance.orders === 1 ? "" : "s"} paid on delivery. Not settled with the shop yet.`
              : "Nothing to hand in right now. Cash and UPI you collect on delivery will add up here until you settle with the shop."}
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <div className="rounded-2xl bg-muted/60 px-4 py-3">
              <p className="text-xs text-muted-foreground">Cash collected</p>
              <p className="font-serif text-xl font-bold text-foreground">{formatINR(cashBalance.cash)}</p>
            </div>
            <div className="rounded-2xl bg-muted/60 px-4 py-3">
              <p className="text-xs text-muted-foreground">UPI on your own number</p>
              <p className="font-serif text-xl font-bold text-foreground">{formatINR(cashBalance.personal_upi)}</p>
            </div>
            {cashBalance.refund_cash_deduct > 0 && (
              <div className="rounded-2xl bg-muted/60 px-4 py-3">
                <p className="text-xs text-muted-foreground">Refunds paid from that cash</p>
                <p className="font-serif text-xl font-bold text-foreground">− {formatINR(cashBalance.refund_cash_deduct)}</p>
              </div>
            )}
            {cashBalance.refund_owed > 0 && (
              <div className="rounded-2xl bg-muted/60 px-4 py-3">
                <p className="text-xs text-muted-foreground">Refunds you paid from your own money</p>
                <p className="font-serif text-xl font-bold text-foreground">− {formatINR(cashBalance.refund_owed)}</p>
              </div>
            )}
            <div className={`rounded-2xl px-4 py-3 sm:col-span-2 ${cashBalance.net_to_hand_in < 0 ? "bg-emerald-500/10" : "bg-[#d39c54]/15"}`}>
              <p className="text-xs text-muted-foreground">
                {cashBalance.net_to_hand_in < 0 ? "The shop owes you" : "You hand in"}
              </p>
              <p className="font-serif text-2xl font-bold text-foreground">{formatINR(Math.abs(cashBalance.net_to_hand_in))}</p>
            </div>
          </div>
          {cashBalance.shop_upi > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">{formatINR(cashBalance.shop_upi)} more came straight to the shop’s UPI, so you owe nothing for it.</p>
          )}
        </section>
      )}

      {(tab === "pickups" || tab === "done") && !cashActive && balance && (balance.owed > 0 || balance.cash_to_deduct > 0) && (
        <section className="rounded-3xl border border-border bg-card p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-foreground">Your refunds on delivery</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Not settled with the shop yet ({balance.count}).</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <div className="rounded-2xl bg-emerald-500/10 px-4 py-3">
              <p className="text-xs text-muted-foreground">The shop owes you</p>
              <p className="font-serif text-xl font-bold text-emerald-700">{formatINR(balance.owed)}</p>
            </div>
            <div className="rounded-2xl bg-muted/60 px-4 py-3">
              <p className="text-xs text-muted-foreground">To deduct from the cash you hand in</p>
              <p className="font-serif text-xl font-bold text-foreground">{formatINR(balance.cash_to_deduct)}</p>
            </div>
          </div>
        </section>
      )}

      {tab === "pickups" && pickups.tasks.length === 0 && !loading && (
        <EmptyState>No returned items to collect</EmptyState>
      )}

      {tab === "pickups" && pickups.tasks.length > 0 && (
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            <Undo2 className="h-4 w-4" /> Items to collect from customers
          </h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {pickups.tasks.map((t) => {
              const q = encodeURIComponent([t.customer_name, t.address ?? ""].filter(Boolean).join(", "));
              return (
                <article key={t.case_id} className="flex flex-col rounded-3xl border border-[#d39c54]/50 bg-card p-5 shadow-sm">
                  <header className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold tracking-wide text-muted-foreground">
                        {t.case_number} · {t.order_number}
                      </p>
                      <h3 className="mt-0.5 text-lg font-semibold text-foreground">{t.customer_name}</h3>
                    </div>
                    <span className="shrink-0 rounded-full bg-[#d39c54]/20 px-2.5 py-1 text-[11px] font-semibold text-[#9a6420]">
                      {t.resolution === "replacement" ? "Old item" : "Collect"}
                    </span>
                  </header>
                  <div className="mt-3 space-y-2 text-sm">
                    <div className="flex items-start gap-2 text-foreground">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#b9772a]" />
                      <div className="min-w-0">
                        <p>{t.address || "No address saved"}</p>
                        {t.address && (
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${q}`}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-block text-xs font-semibold text-[#b9772a] hover:underline"
                          >
                            Open in Maps
                          </a>
                        )}
                      </div>
                    </div>
                    {t.customer_phone && (
                      <a href={`tel:${t.customer_phone}`} className="flex items-center gap-2 font-medium text-foreground hover:text-[#b9772a]">
                        <Phone className="h-4 w-4 text-[#b9772a]" />
                        {t.customer_phone}
                      </a>
                    )}
                  </div>
                  <p className="mt-3 text-xs font-medium text-foreground">{REASON_LABEL[t.reason]}</p>
                  <ul className="mt-1 space-y-1 rounded-2xl bg-muted/50 p-3 text-xs text-foreground">
                    {t.items.map((i, idx) => (
                      <li key={idx}>
                        <span className="font-semibold">{i.qty}×</span> {i.name}
                        {i.variant ? <span className="text-muted-foreground"> ({i.variant})</span> : null}
                      </li>
                    ))}
                  </ul>
                  {t.refund_at_door && (
                    <div className="mt-3 flex items-center justify-between rounded-2xl bg-muted/60 px-4 py-2.5">
                      <span className="text-xs text-foreground">Refund on delivery</span>
                      <span className="font-serif text-lg font-bold text-foreground">{formatINR(t.amount)}</span>
                    </div>
                  )}
                  <button
                    onClick={() => setPickupDlg(t)}
                    className={`${btn.primaryLg} mt-4`}
                  >
                    {t.refund_at_door ? "Collected · record refund" : "Mark as collected"}
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {tab === "ready" && isDeliveryPerson && onRoad.length > 0 && (
        <Link
          to="/admin/deliveries"
          search={{ tab: "road" } as never}
          className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-600/30 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-700 hover:bg-emerald-500/15"
        >
          <span>
            You have {onRoad.length} {onRoad.length === 1 ? "order" : "orders"} on the road
          </span>
          <span className="text-xs font-semibold underline underline-offset-2">Open</span>
        </Link>
      )}

      {tab === "pickups" || tab === "done" ? null : loading && orders.length === 0 ? (
        <EmptyState>{LOADING_TEXT}</EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState>
          {tab === "coming" ? "Nothing coming up" : tab === "road" ? "Nothing on the road" : "Nothing ready"}
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((o) => {
            const ready = o.kitchen_status === "ready";
            // The kitchen accepted the order (and gave a time) but may not have started yet: say exactly that, no more.
            const started = o.kitchen_status === "preparing";
            const eta = ready ? null : etaLabel(o, now); // e.g. "Ready in ~15 min", set by the kitchen when it accepted
            const paid = o.payment_status === "paid";
            const lines = addressLines(o);
            const mapQuery = encodeURIComponent([o.address_snapshot?.recipient_name, ...lines].filter(Boolean).join(", "));
            const phone = o.address_snapshot?.phone || o.customer_phone;
            const mins = minutesSince(new Date(o.created_at).getTime(), now);
            const isRep = !!o.is_replacement;
            const exJob = o.is_exchange ? pickups.exchanges.find((x) => x.order_id === o.id) : undefined;
            const isEx = !!o.is_exchange;
            const repPick = isRep ? pickups.replacement_pickups.find((p) => p.order_id === o.id) : undefined;
            const collect = repPick ? (collectOld[o.id] ?? true) : false;
            return (
              <article key={o.id} className="flex flex-col rounded-3xl border border-border bg-card p-5 shadow-sm">
                <header className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold tracking-wide text-muted-foreground">
                      {o.order_number}
                      {isRep && (
                        <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                          Replacement
                        </span>
                      )}
                      {isEx && (
                        <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                          Exchange
                        </span>
                      )}
                    </p>
                    <h2 className="mt-0.5 text-lg font-semibold text-foreground">{o.customer_name}</h2>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      ready
                        ? "bg-emerald-500/15 text-emerald-600"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {ready ? <CheckCircle2 className="h-3.5 w-3.5" /> : started ? <ChefHat className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
                    {ready
                      ? "Ready to go"
                      : started
                        ? eta
                          ? `Being prepared · ${eta}`
                          : "Being prepared"
                        : eta
                          ? `Accepted · ${eta}`
                          : "Accepted by kitchen"}
                  </span>
                </header>

                <div className="mt-3 space-y-2 text-sm">
                  <div className="flex items-start gap-2 text-foreground">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#b9772a]" />
                    <div className="min-w-0">
                      {lines.length ? lines.map((l, i) => <p key={i}>{l}</p>) : <p className="text-muted-foreground">No address saved</p>}
                      {o.address_snapshot?.instructions && (
                        <p className="mt-1 text-xs text-muted-foreground">Note: {o.address_snapshot.instructions}</p>
                      )}
                      {lines.length > 0 && (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${mapQuery}`}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1 inline-block text-xs font-semibold text-[#b9772a] hover:underline"
                        >
                          Open in Maps
                        </a>
                      )}
                    </div>
                  </div>
                  <a href={`tel:${phone}`} className="flex items-center gap-2 font-medium text-foreground hover:text-[#b9772a]">
                    <Phone className="h-4 w-4 text-[#b9772a]" />
                    {phone}
                  </a>
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Clock className="h-3.5 w-3.5" />
                    Ordered {formatAge(mins)} ago
                  </p>
                </div>

                <ul className="mt-3 space-y-1 rounded-2xl bg-muted/50 p-3 text-xs text-foreground">
                  {(o.order_items ?? []).map((i) => (
                    <li key={i.id}>
                      <span className="font-semibold">{i.qty}×</span> {i.name}
                      {i.variant ? <span className="text-muted-foreground"> ({i.variant})</span> : null}
                    </li>
                  ))}
                </ul>

                {repPick && (
                  <label className="mt-3 flex items-start gap-3 rounded-2xl border border-border bg-muted/50 p-3 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={collect}
                      onChange={(e) => setCollectOld((m) => ({ ...m, [o.id]: e.target.checked }))}
                      className="mt-0.5 h-4 w-4 shrink-0"
                    />
                    <span>
                      <b>Collect the old item</b> from the customer:{" "}
                      {repPick.items.map((i) => `${i.qty}× ${i.name}${i.variant ? ` (${i.variant})` : ""}`).join(", ")}
                    </span>
                  </label>
                )}

                {isEx && exJob && exJob.pickup_pending && (
                  <p className="mt-3 rounded-2xl border border-border bg-muted/50 p-3 text-xs text-foreground">
                    <b>Also collect the old item:</b> {exJob.items.map((i) => `${i.qty}× ${i.name}${i.variant ? ` (${i.variant})` : ""}`).join(", ")}
                  </p>
                )}

                {isEx && exJob ? (
                  <div
                    className={`mt-4 rounded-2xl px-4 py-3 ${exJob.difference > 0 ? "bg-muted/60" : exJob.difference < 0 ? "bg-emerald-500/10" : "bg-muted/50"}`}
                  >
                    <p className="text-xs text-muted-foreground">
                      {exJob.difference > 0 ? "Collect from the customer" : exJob.difference < 0 ? "Pay back to the customer" : "Exchange: nothing to collect"}
                    </p>
                    {exJob.difference !== 0 && (
                      <p className={`font-serif text-xl font-bold ${exJob.difference > 0 ? "text-foreground" : "text-emerald-700"}`}>
                        {formatINR(Math.abs(exJob.difference))}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">{isRep ? "Replacement" : paid ? "Paid" : "To collect"}</span>
                    <span className={`text-lg font-semibold ${isRep || paid ? "text-emerald-600" : "text-foreground"}`}>
                      {isRep ? "Free" : formatINR(o.total_inr)}
                    </span>
                  </div>
                )}

                {(() => {
                  const takenByMe = !!myId && o.out_for_delivery_by === myId;
                  const takenByOther = !!o.out_for_delivery_by && !takenByMe;
                  // Only the delivery person who took this order can hand it over, at the door.
                  const mayHandOver = ready && takenByMe;
                  return (
                    <div className="mt-4 grid gap-2">
                      {!ready ? (
                        <p className="rounded-xl border border-dashed border-border px-3.5 py-2.5 text-center text-xs text-muted-foreground">
                          Waiting for the kitchen
                        </p>
                      ) : (
                        <>
                          {!o.out_for_delivery_by && isDeliveryPerson && (
                            <button
                              disabled={busy}
                              onClick={() => void takeOrder(o)}
                              className={btn.primaryLg}
                            >
                              I&apos;ll deliver this
                            </button>
                          )}
                          {takenByMe && (
                            <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-700">
                              <span>
                                <span className="font-semibold">You are delivering this order</span>
                                <span className="block text-[11px] opacity-80">
                                  Left {fmtTime(o.out_for_delivery_at)} · {formatDuration(tripMs(o, now))} so far
                                </span>
                              </span>
                              <button disabled={busy} onClick={() => void releaseOrder(o)} className="underline underline-offset-2 disabled:opacity-60">
                                Release
                              </button>
                            </div>
                          )}
                          {!o.out_for_delivery_by && !isDeliveryPerson && (
                            <p className="rounded-xl bg-muted/60 px-3.5 py-2 text-center text-xs text-muted-foreground">
                              Waiting for a rider
                            </p>
                          )}
                          {takenByOther && (
                            <p className="rounded-xl bg-muted/60 px-3.5 py-2 text-center text-xs text-muted-foreground">
                              Out for delivery{o.out_for_delivery_by_name ? ` · ${o.out_for_delivery_by_name}` : ""}
                              {o.out_for_delivery_at ? ` · left ${fmtTime(o.out_for_delivery_at)}` : ""}
                            </p>
                          )}
                        </>
                      )}
                      {mayHandOver &&
                        (paid ? (
                          <button
                            disabled={busy}
                            onClick={() => (isEx && exJob ? setExFinish({ order: o, job: exJob }) : isRep ? setRepConfirm(o) : setPending({ kind: "handover_paid", order: o }))}
                            className={btn.primaryLg}
                          >
                            {isEx ? "Exchange delivered" : isRep ? "Replacement delivered" : "Mark delivered"}
                          </button>
                        ) : (
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              disabled={busy}
                              onClick={() => {
                                setUpiInto("shop_upi");
                                setPending({ kind: "collect", order: o, via: "cash" });
                              }}
                              className={btn.primaryLg}
                            >
                              Cash received
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => {
                                setUpiInto("shop_upi");
                                setUpiAsk(o);
                              }}
                              className={btn.secondaryLg}
                            >
                              UPI received
                            </button>
                          </div>
                        ))}
                    </div>
                  );
                })()}
              </article>
            );
          })}
        </div>
      )}

      {tab !== "done" ? null : isDeliveryPerson ? (
        <MyDeliveries myId={myId} refreshKey={orders} now={now} />
      ) : done.length === 0 ? (
        <EmptyState>Nothing delivered yet</EmptyState>
      ) : (
      done.length > 0 && (
        <section>
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            Delivered in the last 24 hours
          </h2>
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {done.map((o) => (
              <div key={o.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="font-medium text-foreground">
                  {o.order_number} · {o.customer_name}
                </span>
                <span className="text-xs text-muted-foreground">{formatINR(o.total_inr)}</span>
              </div>
            ))}
          </div>
        </section>
      )
      )}

      {repConfirm &&
        (() => {
          const rp = pickups.replacement_pickups.find((p) => p.order_id === repConfirm.id);
          const collect = rp ? (collectOld[repConfirm.id] ?? true) : false;
          return (
            <ConfirmDialog
              title="Replacement delivered?"
              intro={`${repConfirm.order_number} for ${repConfirm.customer_name}`}
              effects={[
                "Marks the replacement as delivered.",
                "No payment is taken: it is free.",
                rp
                  ? collect
                    ? "The old item is recorded as collected."
                    : "The old item is NOT recorded as collected: it stays on your pickup list."
                  : "There is no old item to collect.",
              ]}
              confirmLabel="Yes, delivered"
              cancelLabel="Go back"
              tone="default"
              busy={busy}
              onConfirm={() => void handOver(repConfirm, undefined, collect ? rp?.case_id : undefined)}
              onClose={() => setRepConfirm(null)}
            />
          );
        })()}

      {exFinish && (
        <ExchangeFinishDialog
          caseId={exFinish.job.case_id}
          caseNumber={exFinish.job.case_number}
          orderNumber={exFinish.order.order_number}
          difference={exFinish.job.difference}
          mode="delivery"
          pickupPending={exFinish.job.pickup_pending}
          onClose={() => setExFinish(null)}
          onDone={() => {
            setExFinish(null);
            void load(true);
          }}
        />
      )}

      {pickupDlg && (
        <PickupDialog
          task={pickupDlg}
          onClose={() => setPickupDlg(null)}
          onDone={() => {
            setPickupDlg(null);
            void load(true);
          }}
        />
      )}

      {upiAsk && (
        <ModalBackdrop onClose={() => setUpiAsk(null)}>
          <div className={`${MODAL_CARD} max-w-md`}>
            <ModalHeader
              icon={Wallet}
              title="Where did the UPI payment go?"
              subtitle={`Order ${upiAsk.order_number} · ${formatINR(upiAsk.total_inr)}`}
              onClose={() => setUpiAsk(null)}
            />
            <div className={`${MODAL_BODY} grid gap-2`}>
              <button
                onClick={() => {
                  setUpiInto("shop_upi");
                  setPending({ kind: "collect", order: upiAsk, via: "upi" });
                  setUpiAsk(null);
                }}
                className="rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:border-[#282345] hover:bg-secondary/50"
              >
                <span className="block text-sm font-semibold text-foreground">The shop’s UPI / QR code</span>
                <span className="block text-[13px] text-muted-foreground">The money is already in the shop’s account. You owe nothing.</span>
              </button>
              <button
                onClick={() => {
                  setUpiInto("personal_upi");
                  setPending({ kind: "collect", order: upiAsk, via: "upi" });
                  setUpiAsk(null);
                }}
                className="rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:border-[#282345] hover:bg-secondary/50"
              >
                <span className="block text-sm font-semibold text-foreground">My own UPI</span>
                <span className="block text-[13px] text-muted-foreground">Use this only if the shop QR did not work. You hand this amount to the shop when you settle up.</span>
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}

      {pending && copy && (
        <ConfirmDialog
          title={copy.title}
          intro={copy.intro}
          effects={copy.effects}
          confirmLabel={copy.confirmLabel}
          cancelLabel={copy.cancelLabel}
          tone={copy.tone}
          busy={busy}
          onConfirm={() =>
            void handOver(pending.order, pending.kind === "collect" ? pending.via : undefined)
          }
          onClose={() => setPending(null)}
        />
      )}
    </div>
  );
}

/* Mark an old item as collected, and (when the shop agreed to it) pay the refund at the door. */
function PickupDialog({ task, onClose, onDone }: { task: PickupTask; onClose: () => void; onDone: () => void }) {
  const door = task.refund_at_door;
  const [choice, setChoice] = useState<DoorRefundSource | "later" | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (door && !choice) return toast.error("Choose how the refund was handled.");
    setBusy(true);
    try {
      await completePickup({
        caseId: task.case_id,
        refundFrom: door && choice && choice !== "later" ? choice : null,
        reference: choice === "delivery_upi" ? reference : undefined,
      });
      toast.success(door && choice && choice !== "later" ? `Collected · ${formatINR(task.amount)} refund recorded` : "Marked as collected");
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const optCls = (on: boolean) =>
    `w-full rounded-2xl border p-3 text-left transition ${on ? "border-[#d39c54] bg-[#d39c54]/10" : "border-border bg-background hover:border-[#d39c54]/60"}`;

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="admin-theme relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-2xl">
        <h2 className="flex items-center gap-2 font-serif text-2xl font-semibold text-foreground">
          <PackageCheck className="h-6 w-6 text-[#b9772a]" /> Item collected
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {task.customer_name} · {task.order_number}
        </p>
        <ul className="mt-4 space-y-1 rounded-2xl bg-muted/50 p-3 text-sm text-foreground">
          {task.items.map((i, idx) => (
            <li key={idx}>
              <span className="font-semibold">{i.qty}×</span> {i.name}
              {i.variant ? <span className="text-muted-foreground"> ({i.variant})</span> : null}
            </li>
          ))}
        </ul>

        {door && (
          <div className="mt-5">
            <p className="mb-2 text-sm font-semibold text-foreground">Refund {formatINR(task.amount)} to the customer. How did you pay it?</p>
            <div className="space-y-2">
              {DOOR_REFUND_OPTIONS.map((o) => (
                <button key={o.value} type="button" onClick={() => setChoice(o.value)} className={optCls(choice === o.value)}>
                  <span className="block text-sm font-semibold text-foreground">{o.label}</span>
                  <span className="block text-xs text-muted-foreground">{o.hint}</span>
                </button>
              ))}
              <button type="button" onClick={() => setChoice("later")} className={optCls(choice === "later")}>
                <span className="block text-sm font-semibold text-foreground">I did not refund on delivery</span>
                <span className="block text-xs text-muted-foreground">The shop will send the refund online</span>
              </button>
            </div>
            {choice === "delivery_upi" && (
              <input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="UPI reference (optional)"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="mt-3 h-11 w-full rounded-xl border border-border bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-[#d39c54] focus:outline-none focus:ring-4 focus:ring-[#d39c54]/20"
              />
            )}
          </div>
        )}

        <div className="mt-6 grid grid-cols-2 gap-2">
          <button
            onClick={onClose}
            disabled={busy}
            className={btn.ghostLg}
          >
            Go back
          </button>
          <button
            onClick={() => void submit()}
            disabled={busy}
            className={btn.primaryLg}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm"}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

/** The delivery person's own record: what they took, when they picked it up, and how long each delivery took. */
function MyDeliveries({ myId, refreshKey, now }: { myId: string | null; refreshKey: unknown; now: number }) {
  const [range, setRange] = useState<RangeKey>("today");
  const [rows, setRows] = useState<Order[]>(() => (myId ? cacheGet<Order[]>(myDeliveriesKey("today", myId)) : undefined) ?? []);
  const [failed, setFailed] = useState(false);
  const [myPickups, setMyPickups] = useState<PickupHistoryRow[]>(
    () => (myId ? cacheGet<PickupHistoryRow[]>(myPickupsKey("today", myId)) : undefined) ?? [],
  );

  useEffect(() => {
    if (!myId) return;
    let alive = true;
    // Show this range's last result straight away, then refresh quietly.
    setRows(cacheGet<Order[]>(myDeliveriesKey(range, myId)) ?? []);
    setMyPickups(cacheGet<PickupHistoryRow[]>(myPickupsKey(range, myId)) ?? []);
    fetchMyPickupHistory(rangeStart(range))
      .then((r) => {
        cacheSet(myPickupsKey(range, myId), r);
        if (alive) setMyPickups(r);
      })
      .catch(() => {
        if (alive) setMyPickups([]);
      });
    fetchDeliveryRecords(rangeStart(range), myId)
      .then((r) => {
        cacheSet(myDeliveriesKey(range, myId), r);
        if (!alive) return;
        setRows(r);
        setFailed(false);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [myId, range, refreshKey]);

  const mine = rows.filter((o) => o.status !== "cancelled");
  const st = statsFor(mine);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">My deliveries</h2>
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
      </div>

      {failed && <p className="text-xs text-muted-foreground">Your delivery record could not load right now.</p>}

      <div className="grid grid-cols-3 gap-3">
        {[
          { label: "Delivered", value: String(st.delivered) },
          { label: "Average time", value: formatDuration(st.avgMs) },
          { label: "Fastest", value: formatDuration(st.fastestMs) },
        ].map((x) => (
          <div key={x.label} className="rounded-2xl border border-border bg-card p-3 shadow-sm">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{x.label}</p>
            <p className="mt-1 font-serif text-lg font-semibold text-foreground">{x.value}</p>
          </div>
        ))}
      </div>

      {mine.length === 0 ? (
        <EmptyState>No deliveries in this period</EmptyState>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {mine.map((o) => (
            <div key={o.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-foreground">
                  {o.order_number} · {o.customer_name}
                </p>
                <p className="text-xs text-muted-foreground">
                  Picked up {fmtTime(o.out_for_delivery_at)}
                  {o.status === "completed" ? ` · Delivered ${fmtTime(deliveredAtOf(o))}` : " · On the road"}
                  {range !== "today" && o.out_for_delivery_at
                    ? ` · ${new Date(o.out_for_delivery_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
                    : ""}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-sm font-semibold text-foreground">{formatDuration(tripMs(o, now))}</p>
                <p className="text-xs text-muted-foreground">{formatINR(o.total_inr)}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {myPickups.length > 0 && (
        <div className="space-y-2 pt-2">
          <h3 className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">My return pickups</h3>
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {myPickups.map((p) => {
              const rs = refundStatusOf({
                resolution: p.resolution,
                status: p.status,
                refund_at_door: p.refund_at_door,
                method: p.refund_method,
                paid_from: p.refund_paid_from,
              });
              return (
                <div key={p.case_id} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">
                      {p.case_number} · {p.customer_name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Collected {fmtTime(p.pickup_at)}
                      {range !== "today" && p.pickup_at
                        ? ` · ${new Date(p.pickup_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
                        : ""}
                      {" · "}
                      {p.received_at_store_at ? `At store${p.brought_back_by_name ? ` (brought by ${p.brought_back_by_name})` : ""}` : "Not yet at store"}
                    </p>
                  </div>
                  <span className={`shrink-0 text-right text-xs font-semibold ${REFUND_TONE_CLASS[rs.tone]}`}>{rs.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
