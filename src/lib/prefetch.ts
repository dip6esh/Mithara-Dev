import { supabase } from "./supabase";
import {
  CASH_HISTORY_CACHE_KEY,
  CUSTOMERS_CACHE_KEY,
  DELIVERIES_CACHE_KEY,
  DELIVERY_BALANCE_CACHE_KEY,
  DELIVERY_CASH_CACHE_KEY,
  DELIVERY_PICKUPS_CACHE_KEY,
  DELIVERY_WAITING_CACHE_KEY,
  INVOICES_CACHE_KEY,
  ORDERS_HAS_MORE_CACHE_KEY,
  ORDERS_LIST_CACHE_KEY,
  RETURNS_CACHE_KEY,
  RETURN_BALANCES_CACHE_KEY,
  RETURN_HISTORY_CACHE_KEY,
  OWNERS_LIST_CACHE_KEY,
  STAFF_LIST_CACHE_KEY,
  cacheSet,
  deliveryRecordsKey,
  hasCache,
  myDeliveriesKey,
  myPickupsKey,
} from "./adminCache";
import { fetchDeliveriesBoard, fetchDeliveryRecords, fetchWaitingForDelivery, rangeStart } from "./deliveryStats";
import { fetchDeliveryBalances, fetchMyPickupHistory, fetchMyRefundBalance, fetchPickupData, fetchReturnCases } from "./returns";
import { fetchCashSettlements, fetchMyCashBalance, fetchRefundSettlements } from "./cashSettlement";
import { fetchCustomerList } from "./customerList";
import { fetchInvoiceList } from "./invoice";
import { withSortedItems } from "./orderItems";
import { fetchOrdersPage } from "./orderList";
import { canAccess, type AppRole } from "./roles";
import { staffApi, type OwnerRow, type StaffMember } from "./staffApi";

let running = "";

/**
 * Warms the pages a person is allowed to open, right after sign-in, so the first visit to Deliveries or
 * Staff shows its data immediately instead of a "Loading…" moment. Quiet and best-effort: if anything fails the page simply loads its own data as before.
 */
export async function prefetchForRoles(roles: AppRole[]) {
  const sig = roles.join(",");
  if (!sig || running === sig) return;
  running = sig;

  const jobs: Array<PromiseLike<unknown>> = [];

  // Orders: the newest page, exactly as the Orders page itself asks for it. (Refund / invoice badges fill in a moment
  // after the page opens, as they always did on a return visit.)
  if (canAccess(roles, "orders") && !hasCache(ORDERS_LIST_CACHE_KEY)) {
    jobs.push(
      fetchOrdersPage()
        .then(({ page, hasMore }) => {
          cacheSet(ORDERS_LIST_CACHE_KEY, withSortedItems(page));
          cacheSet(ORDERS_HAS_MORE_CACHE_KEY, hasMore);
        })
        .catch(() => undefined),
    );
  }

  if (canAccess(roles, "deliveries") && !hasCache(DELIVERIES_CACHE_KEY)) {
    // The same two small queries the page itself runs (every open delivery + the few most recently handed over).
    // The old version here asked for the 200 OLDEST orders, which got heavier and less useful as history grew.
    jobs.push(
      fetchDeliveriesBoard().then(({ rows, error }) => {
        if (!error) cacheSet(DELIVERIES_CACHE_KEY, withSortedItems(rows.filter((o) => o.delivery_type === "delivery")));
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

  if ((canAccess(roles, "returns") || canAccess(roles, "settle-up")) && !hasCache(RETURN_BALANCES_CACHE_KEY)) {
    jobs.push(
      fetchDeliveryBalances()
        .then((b) => cacheSet(RETURN_BALANCES_CACHE_KEY, b))
        .catch(() => undefined),
    );
  }

  // Payments: Rider cash (settle-up) and Invoices, so both open instantly the first time too.
  if (canAccess(roles, "settle-up")) {
    // The rider accounts themselves are loaded (and cached) by the admin layout for the sidebar number.
    if (!hasCache(CASH_HISTORY_CACHE_KEY)) {
      jobs.push(fetchCashSettlements(10).then((h) => cacheSet(CASH_HISTORY_CACHE_KEY, h)).catch(() => undefined));
    }
    if (!hasCache(RETURN_HISTORY_CACHE_KEY)) {
      jobs.push(fetchRefundSettlements(10).then((h) => cacheSet(RETURN_HISTORY_CACHE_KEY, h)).catch(() => undefined));
    }
  }
  if (canAccess(roles, "customers") && !hasCache(CUSTOMERS_CACHE_KEY)) {
    jobs.push(fetchCustomerList().then((rows) => cacheSet(CUSTOMERS_CACHE_KEY, rows)).catch(() => undefined));
  }
  if (canAccess(roles, "invoices") && !hasCache(INVOICES_CACHE_KEY)) {
    jobs.push(fetchInvoiceList().then((rows) => cacheSet(INVOICES_CACHE_KEY, rows)).catch(() => undefined));
  }

  // The delivery person's own extras on Deliveries: pickup jobs, refund balance and "My deliveries" for today.
  if (canAccess(roles, "deliveries")) {
    if (!hasCache(DELIVERY_PICKUPS_CACHE_KEY)) {
      jobs.push(fetchPickupData().then((d) => cacheSet(DELIVERY_PICKUPS_CACHE_KEY, d)).catch(() => undefined));
    }
    // The "Cash to hand in" card: without this it popped in a moment after the page opened.
    if (!hasCache(DELIVERY_CASH_CACHE_KEY)) {
      jobs.push(fetchMyCashBalance().then((c) => cacheSet(DELIVERY_CASH_CACHE_KEY, c)).catch(() => undefined));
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

  // The Owners list comes from the server (it needs the secret key), which is the slow part of the Staff page,
  // so it is fetched here too. Quiet: any failure just means the page loads it itself.
  if (canAccess(roles, "staff") && !hasCache(OWNERS_LIST_CACHE_KEY)) {
    jobs.push(
      staffApi<{ owners: OwnerRow[] }>("list_owners")
        .then((r) => cacheSet(OWNERS_LIST_CACHE_KEY, r.owners))
        .catch(() => undefined),
    );
  }

  await Promise.allSettled(jobs);
}
