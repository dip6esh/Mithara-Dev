/**
 * Tiny in-memory cache for admin screens ("show what we had instantly, refresh quietly").
 *
 * Every admin page unmounts when you navigate away, which used to throw its data away, so coming
 * back meant a spinner and a full reload. Pages now keep their last result here: it is shown
 * immediately on return while a silent refresh brings it up to date. Lives only for the current
 * browser tab (a reload or sign-out starts clean).
 */
import { useCallback, useState } from "react";

/** Shared keys: one screen can warm another's cache so it opens instantly the first time too. */
export const SETTINGS_CACHE_KEY = "admin:settings:rows";
export const DELIVERIES_CACHE_KEY = "admin:deliveries:orders";
export const STAFF_LIST_CACHE_KEY = "admin:staff:list";
export const STAFF_SETUP_CACHE_KEY = "admin:staff:needs-key";
export const OWNERS_LIST_CACHE_KEY = "admin:staff:owners";
export const INVOICES_CACHE_KEY = "admin:invoices:list";
export const CUSTOMERS_CACHE_KEY = "admin:customers:list";
export const ORDERS_LIST_CACHE_KEY = "admin:orders:list";
export const ORDERS_HAS_MORE_CACHE_KEY = "admin:orders:hasMore";
export const DELIVERY_PICKUPS_CACHE_KEY = "admin:deliveries:pickups";
export const DELIVERY_BALANCE_CACHE_KEY = "admin:deliveries:balance";
export const DELIVERY_WAITING_CACHE_KEY = "admin:delivery-tracking:waiting";
export const DELIVERY_CASH_CACHE_KEY = "admin:deliveries:cash-balance";
export const CASH_ACCOUNTS_CACHE_KEY = "admin:returns:cash-accounts";
export const CASH_HISTORY_CACHE_KEY = "admin:returns:cash-history";
export const RETURN_BALANCES_CACHE_KEY = "admin:returns:balances";
export const RETURN_HISTORY_CACHE_KEY = "admin:returns:settle-history";
/** Delivery-tracking records and "My deliveries" are cached per date range ("today" | "7d" | "30d"). */
export const deliveryRecordsKey = (range: string) => `admin:delivery-tracking:records:${range}`;
export const myDeliveriesKey = (range: string, myId: string) => `admin:deliveries:mine:${myId}:${range}`;
export const myPickupsKey = (range: string, myId: string) => `admin:deliveries:mine-pickups:${myId}:${range}`;

const store = new Map<string, unknown>();

export const hasCache = (key: string) => store.has(key);
export const cacheGet = <T,>(key: string): T | undefined => store.get(key) as T | undefined;
export const cacheSet = (key: string, value: unknown) => {
  store.set(key, value);
};

/** `useState` that starts from the cached value (if any) and writes every update back to the cache. */
export function useCachedState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => (store.has(key) ? (store.get(key) as T) : initial));
  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const v = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        store.set(key, v);
        return v;
      });
    },
    [key],
  );
  return [value, set] as const;
}
export const RETURNS_CACHE_KEY = "admin:returns:cases";
