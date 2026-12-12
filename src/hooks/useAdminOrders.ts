import { useEffect, useRef } from "react";
import { supabase } from "../lib/supabase";

/** Tables whose changes mean "an order, or something about an order, changed". Returns, refunds and credit
 *  notes live in their own tables and do NOT touch the orders row, so they have to be watched directly. */
const ORDER_RELATED_TABLES = ["orders", "order_returns", "order_refunds", "credit_notes", "cod_collections", "cod_settlements"] as const;

/**
 * Shared live-refresh plumbing: refetches (debounced) when any of `tables` changes, when the tab or window
 * becomes visible again (a sleeping laptop / phone misses realtime events), and every `pollMs` as a fallback.
 * Each caller gets its own uniquely named channel, so two screens (or a quick page change) can never collide
 * on one channel and silently lose updates.
 */
function useLiveRefetch(refetch: () => void, tables: readonly string[], pollMs: number) {
  const latest = useRef(refetch);
  latest.current = refetch;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => latest.current(), 400);
    };

    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      let ch = supabase.channel(`admin-live-${Math.random().toString(36).slice(2)}`);
      for (const table of tables) {
        ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, schedule);
      }
      channel = ch.subscribe();
    } catch {
      /* polling below still keeps the screen up to date */
    }
    const poll = setInterval(() => latest.current(), pollMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") latest.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      if (channel) void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Same refetch plumbing for a screen that applies order changes itself and only needs these other tables watched. */
export function useTablesRealtime(refetch: () => void, tables: readonly string[], pollMs = 45_000) {
  useLiveRefetch(refetch, tables, pollMs);
}

/**
 * Keeps an admin screen fresh: refetches when an order changes OR when a return, refund or credit note
 * changes (Supabase Realtime), when the tab comes back into view, and every 45 s as a fallback.
 */
export function useOrdersRealtime(refetch: () => void) {
  useLiveRefetch(refetch, ORDER_RELATED_TABLES, 45_000);
}

/**
 * For screens that show return cases (Returns, an order's refund panel, Revenue). Also watches `orders`,
 * because a replacement / exchange case shows the status of its own new order. Polls faster (30 s).
 */
export function useReturnsRealtime(refetch: () => void) {
  useLiveRefetch(refetch, ORDER_RELATED_TABLES, 30_000);
}

/**
 * Same idea for the menu: refetches when any menu item changes (an order using up stock, an edit in
 * another tab or on another device). Without this, a page only showed stock as of the moment it
 * opened. Realtime for `products` is enabled by migration 009; the 30 s poll and the refetch when
 * the tab becomes visible again cover the case where realtime is unavailable or the connection slept.
 */
export function useProductsRealtime(refetch: () => void) {
  const latest = useRef(refetch);
  latest.current = refetch;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => latest.current(), 400);
    };

    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel(`admin-products-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "products" }, schedule)
        // Stock is kept per pack size now, so it changes on the variant rows when an order is placed.
        .on("postgres_changes", { event: "*", schema: "public", table: "product_variants" }, schedule)
        .subscribe();
    } catch {
      /* polling below still keeps the screen up to date */
    }
    const poll = setInterval(() => latest.current(), 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") latest.current();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      if (channel) supabase.removeChannel(channel);
    };
  }, []);
}
