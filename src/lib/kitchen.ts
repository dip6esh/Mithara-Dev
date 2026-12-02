/**
 * Kitchen Display helpers.
 * The kitchen only ever sees orders whose status is "new" (received). Its own progress lives in
 * orders.kitchen_status and never affects revenue, invoices or stock (see migration 012).
 */
import type { KitchenStatus, Order } from "./types";

/** Cache key of the Kitchen board's order list (also filled by the new-order alert's regular check). */
export const KITCHEN_CACHE_KEY = "admin:kitchen:orders";

export const KITCHEN_STEPS: KitchenStatus[] = ["new", "preparing", "ready"];

export const KITCHEN_LABEL: Record<KitchenStatus, string> = {
  new: "New",
  preparing: "Preparing",
  ready: "Ready",
};

/** Minutes before a ticket turns amber / red. Tune to your real preparation time. */
export const LATE_AFTER_MIN = 15;
export const VERY_LATE_AFTER_MIN = 30;

/** Missing / null means "nothing started yet". */
export const kitchenStatusOf = (o: Pick<Order, "kitchen_status">): KitchenStatus =>
  o.kitchen_status === "preparing" || o.kitchen_status === "ready" ? o.kitchen_status : "new";

export const nextKitchenStatus = (s: KitchenStatus): KitchenStatus | null =>
  s === "new" ? "preparing" : s === "preparing" ? "ready" : null;

export const prevKitchenStatus = (s: KitchenStatus): KitchenStatus | null =>
  s === "ready" ? "preparing" : s === "preparing" ? "new" : null;

/** The moment this ticket's current timer started: arrival for "New", the last tap otherwise. */
export function timerStart(o: Order): number {
  const s = kitchenStatusOf(o);
  const at = s === "new" ? o.created_at : (o.kitchen_status_at ?? o.created_at);
  return new Date(at).getTime();
}

export const minutesSince = (ms: number, now: number) => Math.max(0, Math.floor((now - ms) / 60_000));

export function formatAge(mins: number): string {
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export type AgeTone = "fresh" | "late" | "very-late";
export const ageTone = (mins: number): AgeTone =>
  mins >= VERY_LATE_AFTER_MIN ? "very-late" : mins >= LATE_AFTER_MIN ? "late" : "fresh";

/** "To make now": total quantity per item (and variant) still to be made, across the orders that are not ready yet. */
export function toMakeNow(orders: Order[]): Array<{ key: string; name: string; variant: string | null; qty: number }> {
  const map = new Map<string, { key: string; name: string; variant: string | null; qty: number }>();
  for (const o of orders) {
    if (kitchenStatusOf(o) === "ready") continue;
    for (const i of o.order_items ?? []) {
      if (i.prepared_at) continue; // already made: nothing left to cook for this one
      const variant = i.variant?.trim() || null;
      const key = `${i.name.trim().toLowerCase()}|${(variant ?? "").toLowerCase()}`;
      const row = map.get(key) ?? { key, name: i.name.trim(), variant, qty: 0 };
      row.qty += i.qty;
      map.set(key, row);
    }
  }
  return [...map.values()].sort((a, b) => b.qty - a.qty);
}

/** True when a Supabase error means migration 012 has not been run yet. */
export const isMissingKitchenColumn = (err: unknown) => {
  const e = err as { code?: string; message?: string } | null;
  return !!e && (e.code === "42703" || /kitchen_status/i.test(e.message ?? ""));
};

/** Kitchen has finished it and it is waiting for the team to send it out / for the customer to collect. */
export const isReadyForDispatch = (o: Pick<Order, "status" | "kitchen_status">) =>
  o.status === "new" && o.kitchen_status === "ready";

/** The only moment an order may be handed over: still open and marked ready by the kitchen. */
export const canHandOver = (o: Pick<Order, "status" | "kitchen_status">) => isReadyForDispatch(o);

/** Home delivery: only the delivery person who took the order may hand it over (at the door). */
export const isHomeDelivery = (o: Pick<Order, "delivery_type">) => o.delivery_type === "delivery";

export const DELIVERY_ONLY_MESSAGE =
  "Home deliveries are handed over by the delivery person who took the order, at the customer's door.";

export const NOT_READY_MESSAGE = "The kitchen has not marked this order ready yet, so it cannot be handed over.";

/** Wording shared by the kitchen board and the Orders list. */
export const readyLabel = (o: Pick<Order, "delivery_type">) =>
  o.delivery_type === "pickup" ? "Ready for pickup" : "Ready for delivery";

/**
 * Item-by-item progress. Orders with more than one item get a checklist: each item is ticked off as it is
 * prepared and "Food ready" switches on once all are done. A single-item order keeps the plain one-tap flow.
 * Needs migration 015 (the prepared_at column); without it the board behaves exactly as before.
 */
export type ItemProgress = { tracked: boolean; done: number; total: number; allDone: boolean };

export function itemProgress(o: Pick<Order, "order_items">): ItemProgress {
  const items = o.order_items ?? [];
  const supported = items.length > 0 && items.every((i) => "prepared_at" in i);
  const done = items.filter((i) => !!i.prepared_at).length;
  return { tracked: supported && items.length > 1, done, total: items.length, allDone: items.length > 0 && done === items.length };
}

/** True when a Supabase error means migration 015 has not been run yet. */
export const isMissingItemColumn = (err: unknown) => {
  const e = err as { code?: string; message?: string } | null;
  return !!e && (e.code === "42703" || /prepared_at/i.test(e.message ?? ""));
};

/**
 * Accepting an order (migrations 027 + 028).
 * A new order is NOT accepted until the kitchen taps "Accept order" and enters a preparation time. Accepting does
 * NOT start preparing: the order stays in the kitchen's New column (accepted) until the kitchen really starts, and
 * only then moves to Preparing. Orders already Preparing / Ready count as accepted too (they were handled before
 * this step existed). Anything that tells delivery staff about an order must check this first.
 */
export const isAccepted = (o: Pick<Order, "kitchen_status" | "accepted_at">) =>
  !!o.accepted_at || o.kitchen_status === "preparing" || o.kitchen_status === "ready";

/** Quick choices in the accept box, in minutes. */
export const PREP_PRESETS = [10, 15, 20, 30, 45, 60, 90, 120];
export const MAX_PREP_MIN = 24 * 60;

export type PrepUnit = "min" | "hr";

/** Typed value + unit -> whole minutes, or null when it is not a usable time (empty, zero, negative, over 24 h). */
export function toPrepMinutes(value: number, unit: PrepUnit): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const mins = Math.round(unit === "hr" ? value * 60 : value);
  return mins >= 1 && mins <= MAX_PREP_MIN ? mins : null;
}

/** "20 min", "1h", "1h 30m" */
export function formatPrepTime(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Whole minutes until the promised ready time (negative once it has passed); null when no time was set. */
export function minutesToReady(o: Pick<Order, "ready_by">, now: number): number | null {
  if (!o.ready_by) return null;
  return Math.ceil((new Date(o.ready_by).getTime() - now) / 60_000);
}

/** Short text for the estimate, or null when the kitchen did not set one: "Ready in ~12 min" / "Due now" / "Delayed by 8 min". */
export function etaLabel(o: Pick<Order, "ready_by">, now: number): string | null {
  const left = minutesToReady(o, now);
  if (left === null) return null;
  if (left > 0) return `Ready in ~${formatPrepTime(left)}`;
  return left === 0 ? "Due now" : `Delayed by ${formatPrepTime(-left)}`;
}

/** The promised ready time has passed by at least a minute (and a time was set). */
export const isDelayed = (o: Pick<Order, "ready_by">, now: number): boolean => {
  const left = minutesToReady(o, now);
  return left !== null && left < 0;
};

/** One-tap "needs this much longer" buttons shown on a delayed order. Each counts from now. */
export const EXTEND_PRESETS = [5, 10, 15] as const;

/** True when a Supabase error means migration 027 has not been run yet. */
export const isMissingPrepColumn = (err: unknown) => {
  const e = err as { code?: string; message?: string } | null;
  return !!e && (e.code === "42703" || /prep_minutes|ready_by|accepted_at/i.test(e.message ?? ""));
};
