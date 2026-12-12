import { useSyncExternalStore } from "react";

/**
 * How many of each item are left today, as last read from the live menu.
 * Stock is kept per pack size, so each size has its own number (database update 040). An old item with no sizes
 * saved uses one number for the whole item, shared by its sizes. The menu cards and the cart both ask here, so
 * the limit is the same everywhere. Plain TypeScript with no browser access at import time (safe during
 * server-side rendering).
 */
const itemLeft = new Map<string, number | null>(); // old items: one number for the whole item
const sizeLeft = new Map<string, number | null>(); // `${item name}|${size id}` -> units left (null = unlimited)
let version = 0;
const listeners = new Set<() => void>();

export type StockSource = {
  name: string;
  /** The item's own number (old items without sizes). */
  stockLeft?: number | null;
  /** Each size's own number. `stockLeft` missing = the database does not keep stock per size yet. */
  variants?: Array<{ id: string; stockLeft?: number | null }>;
};

export function setStockLeft(items: StockSource[]): void {
  let changed = false;
  const put = (map: Map<string, number | null>, key: string, v: number | null) => {
    if (!map.has(key) || map.get(key) !== v) {
      map.set(key, v);
      changed = true;
    }
  };
  for (const it of items) {
    put(itemLeft, it.name, it.stockLeft ?? null);
    for (const v of it.variants ?? []) {
      if (v.stockLeft !== undefined) put(sizeLeft, `${it.name}|${v.id}`, v.stockLeft);
    }
  }
  if (changed) {
    version += 1;
    listeners.forEach((fn) => fn());
  }
}

/** What limits this size: its own number, or (old items) the item's number shared with its other sizes. */
export type StockRule = { left: number | null; shared: boolean };

export function stockRuleFor(name: string, variantId: string): StockRule {
  const k = `${name}|${variantId}`;
  if (sizeLeft.has(k)) return { left: sizeLeft.get(k) ?? null, shared: false };
  return { left: itemLeft.get(name) ?? null, shared: true };
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** Changes whenever any stock number changes, so a component using it redraws with the new limit. */
export const useStockVersion = (): number => useSyncExternalStore(subscribe, () => version, () => 0);
