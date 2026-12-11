import { useSyncExternalStore } from "react";

/**
 * How many of each item are left today, as last read from the live menu. null = no daily limit.
 * The menu cards and the cart both ask here, so the limit is the same everywhere. Plain TypeScript with no browser
 * access at import time, so it is safe during server-side rendering.
 */
const left = new Map<string, number | null>();
let version = 0;
const listeners = new Set<() => void>();

export function setStockLeft(items: Array<{ name: string; stockLeft?: number | null }>): void {
  let changed = false;
  for (const it of items) {
    const v = it.stockLeft ?? null;
    if (left.get(it.name) !== v) {
      left.set(it.name, v);
      changed = true;
    }
  }
  if (changed) {
    version += 1;
    listeners.forEach((fn) => fn());
  }
}

/** Units left today for this item (shared by all its pack sizes), or null when it has no daily limit. */
export const getStockLeft = (name: string): number | null => left.get(name) ?? null;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** Changes whenever any stock number changes, so a component using it redraws with the new limit. */
export const useStockVersion = (): number => useSyncExternalStore(subscribe, () => version, () => 0);
