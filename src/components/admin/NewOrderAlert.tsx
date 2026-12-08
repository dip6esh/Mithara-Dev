import { withSortedItems } from "../../lib/orderItems";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Bell, BellOff, BellRing, Phone, MapPin, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { formatINR } from "../../lib/enquiry";
import { paymentSummary, type PaymentTone } from "../../lib/orderFlow";
import {
  isAudioBlocked,
  playOrderChime,
  setSoundEnabled,
  startRinging,
  stopRinging,
  unlockAudio,
  useSoundEnabled,
} from "../../lib/orderSound";
import { hasSeenOrder, markOrdersSeenForTeam } from "../../lib/seenOrders";
import { cacheSet } from "../../lib/adminCache";
import { KITCHEN_CACHE_KEY, formatPrepTime, isMissingPrepColumn } from "../../lib/kitchen";
import { PrepTimePicker } from "./PrepTimePicker";
import { MODAL_BODY, MODAL_CARD, MODAL_LABEL, ModalHeader, StatusChip, btn, type Tone } from "./ui";
import type { Order } from "../../lib/types";

/** The cream icon tile of the header holds a bell that keeps ringing while orders wait. */
const RingingBell = ({ className = "" }: { className?: string }) => <Bell className={`${className} adm-bell`} aria-hidden="true" />;

/** Payment chip colour: paid = green, still to collect = grey, waiting for the customer = grey. */
const PAY_CHIP_TONE: Record<PaymentTone, Tone> = { paid: "done", due: "progress", waiting: "neutral" };

/* ------------------------------------------------------------------ */
/*  Shared state. Lives outside React because every admin page mounts   */
/*  its own AdminLayout: this keeps the queue and the "already seen"    */
/*  list alive while the admin navigates between pages.                 */
/* ------------------------------------------------------------------ */
const EMPTY: Order[] = [];
const QUEUE_LIMIT = 50;
let known: Set<string> | null = null;
let queue: Order[] = EMPTY;
/** Goes up every time new orders arrive. The bell rings once per arrival, never when an order is acknowledged. */
let arrivalSeq = 0;
/** When each queued order showed up here (ms). 0 = was already waiting when the page loaded: no "NEW" tag. */
const arrivedAt = new Map<string, number>();
const NEW_TAG_MS = 60_000;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function dismissAll() {
  markOrdersSeenForTeam(queue.map((o) => o.id));
  queue = EMPTY;
  arrivedAt.clear();
  stopRinging();
  emit();
}

/** Acknowledge one order. The rest stay on screen; the bell stops only once none are left. */
function dismissOne(id: string) {
  markOrdersSeenForTeam([id]);
  const next = queue.filter((o) => o.id !== id);
  arrivedAt.delete(id);
  queue = next.length > 0 ? next : EMPTY;
  if (next.length === 0) stopRinging();
  emit();
}

/**
 * An order the team has already dealt with: acknowledged by anyone on the team (alert_seen_at) or on this
 * browser (Got it / Dismiss / View orders, or any tap on the Kitchen board), or already being prepared /
 * ready on the kitchen board. These never pop up or ring again, not even after a refresh.
 */
/**
 * Accepted by the person who took the order, at the moment they created it (phone / walk-in order with a preparation
 * time). The kitchen still gets the pop-up and the bell, but only has to tap "Got it": it is not asked for a time again.
 */
const acceptedAtCreation = (o: Order) =>
  !!o.accepted_at && !!o.created_by && Math.abs(new Date(o.accepted_at).getTime() - new Date(o.created_at).getTime()) < 5000;

const alreadyHandled = (o: Order) =>
  !!o.alert_seen_at ||
  (!!o.accepted_at && !acceptedAtCreation(o)) ||
  hasSeenOrder(o.id) ||
  o.kitchen_status === "preparing" ||
  o.kitchen_status === "ready";

/**
 * Looks for "Order received" orders that nobody has acknowledged yet. A refresh or a restart still shows
 * an order that was never seen (an unattended order must never be hidden), but not one that was.
 * Orders handled elsewhere (acknowledged on another device, started in the kitchen) drop out on the next check.
 */
async function checkForNewOrders() {
  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*)")
    .eq("status", "new")
    .order("created_at", { ascending: false })
    .limit(QUEUE_LIMIT);
  if (error || !data) return;
  const fetched = withSortedItems(data as Order[]);
  // This check already loads every open order with its items: hand it to the Kitchen board so it opens instantly.
  cacheSet(KITCHEN_CACHE_KEY, [...fetched].reverse());
  const rows = fetched.filter((o) => !alreadyHandled(o));
  const live = new Set(rows.map((o) => o.id));

  if (!known) {
    known = new Set(live);
    if (rows.length > 0) {
      rows.forEach((o) => arrivedAt.set(o.id, 0));
      queue = rows;
      arrivalSeq += 1;
      emit();
    }
    return;
  }

  const fresh = rows.filter((o) => !known!.has(o.id));
  rows.forEach((o) => known!.add(o.id));
  // Only prune when the list was not cut off by the limit, otherwise an old order could drop out by mistake.
  const stillWaiting = fetched.length < QUEUE_LIMIT ? queue.filter((q) => live.has(q.id)) : queue;
  const pruned = stillWaiting.length !== queue.length;
  if (pruned) queue.filter((q) => !live.has(q.id)).forEach((q) => arrivedAt.delete(q.id));

  if (fresh.length > 0) {
    const now = Date.now();
    fresh.forEach((o) => arrivedAt.set(o.id, now));
    queue = [...fresh, ...stillWaiting.filter((q) => !fresh.some((f) => f.id === q.id))];
    arrivalSeq += 1;
    emit();
  } else if (pruned) {
    queue = stillWaiting.length > 0 ? stillWaiting : EMPTY;
    if (stillWaiting.length === 0) stopRinging();
    emit();
  }
}

function ago(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function addressLine(o: Order): string {
  const a = o.address_snapshot;
  if (!a) return "";
  return [a.flat, a.building, a.street, a.area, a.city, a.pincode].filter(Boolean).join(", ");
}

/** Bell button for the admin header: turns the new-order sound on or off (and plays a test ring). */
export function OrderSoundToggle({ tone = "light" }: { tone?: "light" | "dark" }) {
  const on = useSoundEnabled();
  const Icon = on ? BellRing : BellOff;
  return (
    <button
      type="button"
      onClick={() => {
        unlockAudio();
        const next = !on;
        setSoundEnabled(next);
        if (next) playOrderChime(); // test ring, also proves the browser allows sound
      }}
      aria-pressed={on}
      title={on ? "New-order sound is on (click to mute)" : "New-order sound is muted (click to turn on)"}
      className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-2 text-xs font-medium transition-colors sm:px-3.5 sm:text-[13px] ${
        tone === "dark"
          ? "border-white/15 bg-white/10 text-white hover:bg-white/15"
          : "border-border bg-card text-foreground hover:border-[#d39c54]"
      }`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">{on ? "Sound on" : "Muted"}</span>
    </button>
  );
}

/**
 * Accept one order right inside the pop-up: choose how long it will take, then accept.
 * Accepting only confirms the order and sets the time (the same as on the Kitchen board): it waits in the kitchen's
 * New tab until they really start preparing. Only after accepting does delivery staff see it. Until then the order
 * stays here and the bell keeps reminding.
 */
function AcceptBox({ order }: { order: Order }) {
  const [minutes, setMinutes] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  // Time already set by whoever took the order: nothing to ask, just let the kitchen acknowledge it.
  if (acceptedAtCreation(order)) {
    return (
      <div className="mt-3 border-t border-border pt-3">
        <p className="text-sm text-foreground">
          Time already set{order.created_by_name ? ` by ${order.created_by_name}` : ""}
          {order.prep_minutes ? ` · ready in about ${formatPrepTime(order.prep_minutes)}` : ""}.
        </p>
        <button type="button" onClick={() => dismissOne(order.id)} className={`${btn.primaryLg} mt-3 w-full`}>
          Got it
        </button>
      </div>
    );
  }

  const accept = async () => {
    if (minutes === null || busy) return;
    setBusy(true);
    const { data, error } = await supabase
      .from("orders")
      .update({ prep_minutes: minutes, updated_at: new Date().toISOString() })
      .eq("id", order.id)
      .eq("status", "new")
      .is("accepted_at", null) // never overwrite an order someone else already accepted
      .select("id");
    setBusy(false);
    if (error) {
      toast.error(
        isMissingPrepColumn(error)
          ? "Preparation time is not set up yet. Run migrations 027 and 028 (accept with preparation time) in Supabase."
          : error.message || "Could not accept the order",
      );
      return;
    }
    if (!data || data.length === 0) {
      toast.info(`Order ${order.order_number} was already accepted or is no longer open.`);
    }
    dismissOne(order.id); // accepted: off the pop-up (and the bell stops once none are left)
    void checkForNewOrders();
  };

  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className={`mb-2 ${MODAL_LABEL}`}>How long will it take?</p>
      <PrepTimePicker value={minutes} onChange={setMinutes} compact />
      <button type="button" onClick={() => void accept()} disabled={minutes === null || busy} className={`${btn.primaryLg} mt-3 w-full`}>
        {busy ? "Accepting…" : minutes === null ? "Pick a time to accept" : `Accept order · ready in ~${formatPrepTime(minutes)}`}
      </button>
    </div>
  );
}

/**
 * Pop-up + repeating sound whenever a new order arrives, on every admin page.
 * Detects orders through Supabase Realtime, with a 15 s poll as a fallback.
 */
export function NewOrderAlert() {
  const orders = useSyncExternalStore(
    subscribe,
    () => queue,
    () => EMPTY,
  );
  const soundOn = useSoundEnabled();
  const [blocked, setBlocked] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [, tick] = useState(0);
  const count = orders.length;

  // Detection
  useEffect(() => {
    void checkForNewOrders();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void checkForNewOrders(), 400);
    };
    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel(`admin-new-order-alert-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "orders" }, schedule)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "orders" }, schedule)
        .subscribe();
    } catch {
      /* polling below still catches new orders */
    }
    const poll = setInterval(() => void checkForNewOrders(), 15_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkForNewOrders();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  // Browsers need one tap before they allow sound. iPhones only accept a finished tap (touchend / click),
  // and drop the permission again after a screen lock or app switch, so keep listening instead of "once".
  useEffect(() => {
    const unlock = () => unlockAudio();
    const events = ["touchend", "click", "pointerup", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, unlock, { passive: true }));
    const onVisible = () => {
      if (document.visibilityState === "visible") setBlocked(isAudioBlocked());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      events.forEach((e) => window.removeEventListener(e, unlock));
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Ring when new orders arrive, then remind every 90 s until every order is acknowledged.
  // The key is the arrival number, so acknowledging one order never makes the bell ring again.
  const batch = String(arrivalSeq);
  useEffect(() => {
    if (count > 0 && soundOn) startRinging(batch);
    else stopRinging();
  }, [count, soundOn, batch]);

  // "Dismiss all" needs a second tap (when several orders wait) so nobody clears orders they never saw.
  useEffect(() => setConfirmAll(false), [count]);
  useEffect(() => {
    if (!confirmAll) return;
    const t = setTimeout(() => setConfirmAll(false), 4000);
    return () => clearTimeout(t);
  }, [confirmAll]);
  const requestDismissAll = () => {
    if (count > 1 && !confirmAll) {
      setConfirmAll(true);
      return;
    }
    dismissAll();
  };

  // Tab title + "is sound blocked?" + live "x min ago" while the popup is open.
  useEffect(() => {
    if (count === 0) {
      setBlocked(false);
      return;
    }
    const original = document.title;
    let flip = false;
    const t = setInterval(() => {
      flip = !flip;
      document.title = flip ? `🔔 ${count} new order${count > 1 ? "s" : ""}!` : original;
      setBlocked(isAudioBlocked());
      tick((n) => n + 1);
    }, 1000);
    setBlocked(isAudioBlocked());
    return () => {
      clearInterval(t);
      document.title = original;
    };
  }, [count]);

  if (count === 0) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="new-order-title"
      className="adm-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-[#1c1733]/60 p-4"
      onTouchEnd={unlockAudio}
      onClick={unlockAudio}
    >
      <div className={`${MODAL_CARD} max-w-lg`}>
        <ModalHeader
          icon={RingingBell}
          titleId="new-order-title"
          title={count === 1 ? "New order received" : `${count} new orders received`}
          subtitle={
            orders.every(acceptedAtCreation)
              ? count > 1
                ? "These orders already have a time. Tap Got it on each to stop the bell."
                : "This order already has a time. Tap Got it to stop the bell."
              : count > 1
                ? "Choose a preparation time and accept each order. The bell keeps reminding until you do."
                : "Choose how long it will take, then accept the order."
          }
          onClose={requestDismissAll}
          closeLabel={count > 1 ? "Close all" : "Close"}
          closeContent={confirmAll ? <span className="px-1 text-xs font-semibold">Tap again to close all {count}</span> : undefined}
        />

        {blocked && soundOn && (
          <div className="flex items-center gap-2 border-b border-border bg-secondary px-5 py-2.5 text-xs text-foreground sm:px-6">
            <Volume2 className="h-4 w-4 shrink-0 text-[#a8691d]" aria-hidden="true" />
            <span>Your browser is blocking sound. Tap anywhere on this window to hear the bell. On iPhone, also turn the silent switch off.</span>
          </div>
        )}

        <ul className={`${MODAL_BODY} space-y-3`}>
          {orders.map((o) => {
            const pay = paymentSummary(o);
            const addr = addressLine(o);
            const isNew = (arrivedAt.get(o.id) ?? 0) > Date.now() - NEW_TAG_MS;
            return (
              <li key={o.id} className={`rounded-xl border bg-card p-4 ${isNew ? "border-[#d39c54]" : "border-border"}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-[15px] font-semibold text-foreground">
                      {o.order_number}
                      {isNew && <StatusChip tone="attention">New</StatusChip>}
                      <StatusChip tone="neutral">{o.delivery_type === "pickup" ? "Pickup" : "Delivery"}</StatusChip>
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{ago(o.created_at)}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-xl font-bold tabular-nums tracking-tight text-foreground">{formatINR(o.total_inr)}</p>
                    <span className="mt-1 inline-flex">
                      <StatusChip tone={PAY_CHIP_TONE[pay.tone]}>{pay.label}</StatusChip>
                    </span>
                  </div>
                </div>

                <div className="mt-3 space-y-1 text-[13px] text-muted-foreground">
                  <p className="flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="text-foreground">{o.customer_name}</span> · {o.customer_phone}
                  </p>
                  {o.delivery_type === "delivery" && addr && (
                    <p className="flex items-start gap-1.5">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {addr}
                    </p>
                  )}
                </div>

                {o.order_items && o.order_items.length > 0 && (
                  <ul className="mt-3 divide-y divide-border border-t border-border text-sm">
                    {o.order_items.map((it) => (
                      <li key={it.id} className="py-2">
                        <div className="flex justify-between gap-3">
                          <span className="min-w-0 text-foreground">
                            {it.name}
                            {it.variant ? <span className="text-muted-foreground"> · {it.variant}</span> : null}
                            <span className="text-muted-foreground"> × {it.qty}</span>
                          </span>
                          <span className="shrink-0 tabular-nums text-foreground">{formatINR(it.unit_price * it.qty)}</span>
                        </div>
                        {it.note && (
                          <p className="mt-1 rounded-lg bg-secondary px-2.5 py-1 text-xs font-medium text-foreground">Note: {it.note}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {o.notes && (
                  <p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-secondary px-3 py-2 text-xs text-foreground">
                    Order note: {o.notes}
                  </p>
                )}

                <AcceptBox order={o} />
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
