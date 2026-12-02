import { supabase } from "./supabase";
import {
  DELIVERIES_CACHE_KEY,
  DELIVERY_BALANCE_CACHE_KEY,
  DELIVERY_PICKUPS_CACHE_KEY,
  DELIVERY_WAITING_CACHE_KEY,
  RETURNS_CACHE_KEY,
  RETURN_BALANCES_CACHE_KEY,
  STAFF_LIST_CACHE_KEY,
  cacheSet,
  deliveryRecordsKey,
  hasCache,
  myDeliveriesKey,
  myPickupsKey,
} from "./adminCache";
import { fetchDeliveryRecords, fetchWaitingForDelivery, rangeStart } from "./deliveryStats";
import { fetchDeliveryBalances, fetchMyPickupHistory, fetchMyRefundBalance, fetchPickupData, fetchReturnCases } from "./returns";
import { withSortedItems } from "./orderItems";
import { canAccess, type AppRole } from "./roles";
import type { Order } from "./types";
import type { StaffMember } from "./staffApi";

let running = "";

/**
 * Warms the pages a person is allowed to open, right after sign-in, so the first visit to Deliveries or
 * Staff shows its data immediately (like Orders and the Kitchen board already do) instead of a "Loading…"
 * moment. Quiet and best-effort: if anything fails the page simply loads its own data as before.
 */
export async function prefetchForRoles(roles: AppRole[]) {
  const sig = roles.join(",");
  if (!sig || running === sig) return;
  running = sig;

  const jobs: Array<PromiseLike<unknown>> = [];

  if (canAccess(roles, "deliveries") && !hasCache(DELIVERIES_CACHE_KEY)) {
    jobs.push(
      supabase
        .from("orders")
        .select("*, order_items(*)")
        .eq("delivery_type", "delivery")
        .in("status", ["new", "completed"])
        .order("created_at", { ascending: true })
        .limit(200)
        .then(({ data, error }) => {
          if (!error && data) cacheSet(DELIVERIES_CACHE_KEY, withSortedItems((data as Order[]).filter((o) => o.delivery_type === "delivery")));
        }),
    );
  }

  // Delivery tracking (today's view) and the return cases both it and Returns use.
  if (canAccess(roles, "delivery-tracking") && !hasCache(deliveryRecordsKey("today"))) {
    jobs.push(
      Promise.all([fetchDeliveryRecords(rangeStart("today")), fetchWaitingForDelivery()])
        .then(([rec, wait]) => {
          cacheSet(deliveryRecordsKey("today"), rec);
          cacheSet(DELIVERY_WAITING_CACHE_KEY, wait);
        })
        .catch(() => undefined),
    );
  }

  if ((canAccess(roles, "returns") || canAccess(roles, "delivery-tracking")) && !hasCache(RETURNS_CACHE_KEY)) {
    jobs.push(
      fetchReturnCases()
        .then((c) => cacheSet(RETURNS_CACHE_KEY, c))
        .catch(() => undefined),
    );
  }

  if (canAccess(roles, "returns") && !hasCache(RETURN_BALANCES_CACHE_KEY)) {
    jobs.push(
      fetchDeliveryBalances()
        .then((b) => cacheSet(RETURN_BALANCES_CACHE_KEY, b))
        .catch(() => undefined),
    );
  }

  // The delivery person's own extras on Deliveries: pickup jobs, refund balance and "My deliveries" for today.
  if (canAccess(roles, "deliveries")) {
    if (!hasCache(DELIVERY_PICKUPS_CACHE_KEY)) {
      jobs.push(fetchPickupData().then((d) => cacheSet(DELIVERY_PICKUPS_CACHE_KEY, d)).catch(() => undefined));
    }
    if (!hasCache(DELIVERY_BALANCE_CACHE_KEY)) {
      jobs.push(fetchMyRefundBalance().then((b) => cacheSet(DELIVERY_BALANCE_CACHE_KEY, b)).catch(() => undefined));
    }
    jobs.push(
      supabase.auth
        .getSession()
        .then(async ({ data }) => {
          const id = data.session?.user?.id;
          if (!id || hasCache(myDeliveriesKey("today", id))) return;
          const since = rangeStart("today");
          const [mine, pk] = await Promise.all([fetchDeliveryRecords(since, id), fetchMyPickupHistory(since)]);
          cacheSet(myDeliveriesKey("today", id), mine);
          cacheSet(myPickupsKey("today", id), pk);
        })
        .catch(() => undefined),
    );
  }

  if (canAccess(roles, "staff") && !hasCache(STAFF_LIST_CACHE_KEY)) {
    jobs.push(
      supabase
        .from("staff_members")
        .select("*")
        .order("created_at", { ascending: true })
        .then(({ data, error }) => {
          if (!error && data) cacheSet(STAFF_LIST_CACHE_KEY, data as StaffMember[]);
        }),
    );
  }

  await Promise.allSettled(jobs);
}
