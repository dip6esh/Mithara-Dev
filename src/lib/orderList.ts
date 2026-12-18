import { supabase } from "./supabase";
import type { Order } from "./types";

/** How many orders Admin → Orders loads at a time (older ones are loaded on request). */
export const ORDERS_PAGE_SIZE = 500;

/**
 * The newest `limit` orders with their items, for Admin → Orders. Used by the page and by the sign-in warm-up so the
 * page opens with its list already there. `hasMore` says whether older orders exist beyond `limit`. Throws on error.
 */
export async function fetchOrdersPage(limit: number = ORDERS_PAGE_SIZE): Promise<{ page: Order[]; hasMore: boolean }> {
  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*)")
    .order("created_at", { ascending: false })
    .limit(limit + 1); // one extra row tells us whether older orders exist
  if (error) throw error;
  const rows = (data || []) as unknown as Order[];
  return { page: rows.slice(0, limit), hasMore: rows.length > limit };
}
