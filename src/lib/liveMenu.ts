import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import type { MenuDefaults, MenuItem } from "../components/ProductDetail";
import { setStockLeft } from "./stockLimits";
import { stockLeftToday } from "./variantStock";

/**
 * The menu a website page shows: always the live menu managed in Admin > Menu (items, photos, pack sizes, prices).
 * There is no built-in copy of the menu. If an item is deleted or hidden in Admin > Menu it disappears from the
 * website; if nothing is left the page shows a short "being refreshed" notice. If the menu cannot be loaded
 * (network, database down) the last menu loaded in this visit stays on screen, otherwise the notice shows.
 */

type Category = "kunafa" | "baklava" | "gelato";
export type WebsiteMenu = { menu: MenuItem[]; defaults: MenuDefaults; loading: boolean };

type ProductRow = {
  name: string;
  description: string | null;
  ingredients: string[] | null;
  allergens: string[] | null;
  allergen_notes: string | null;
  price_label: string | null;
  topping: string | null;
  weight: string | null;
  image_url: string | null;
  image_alt: string | null;
  status: string;
  dietary: string[] | null;
  temperature: string | null;
  shelf_life: string | null;
  storage: string | null;
  daily_stock: number | null;
  stock_remaining: number | null;
  stock_reset_at?: string | null;
};
type VariantRow = {
  item_name: string;
  variant_id: string;
  label: string | null;
  price_inr: number;
  sort_order: number;
  is_available: boolean;
  image_url: string | null;
  image_alt: string | null;
  // This size's own stock (database update 040). Missing entirely when that update has not been run.
  daily_stock?: number | null;
  stock_remaining?: number | null;
  stock_reset_at?: string | null;
};

const rupee = (n: number) => `₹${Math.round(n)}`;

/** Price text in the shape the menu cards and the cart already understand. */
function priceText(variants: VariantRow[], fallbackLabel: string | null): string {
  const vs = variants.filter((v) => v.is_available).sort((a, b) => a.sort_order - b.sort_order);
  if (vs.length === 0) return fallbackLabel ?? "";
  if (vs.length === 1 && vs[0].variant_id === "std") return `₹ ${Math.round(vs[0].price_inr)}/-`;
  return `${vs.map((v) => (v.label || v.variant_id).replace(/\s+/g, "")).join("/")} - ${vs.map((v) => rupee(v.price_inr)).join("/")}`;
}

/** Most common non-empty value, used for the "Dietary / Served / Shelf life / Storage" strip under the menu. */
function common<T>(vals: (T | null | undefined)[], key: (v: T) => string): T | undefined {
  const counts = new Map<string, { v: T; n: number }>();
  for (const v of vals) {
    if (v === null || v === undefined) continue;
    const k = key(v);
    if (!k) continue;
    const c = counts.get(k);
    if (c) c.n++;
    else counts.set(k, { v, n: 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n)[0]?.v;
}

async function loadLive(category: Category): Promise<{ menu: MenuItem[]; defaults: MenuDefaults } | null> {
  const [{ data: products, error }, { data: variants, error: vErr }] = await Promise.all([
    supabase
      .from("products")
      .select(
        "name, description, ingredients, allergens, allergen_notes, price_label, topping, weight, image_url, image_alt, status, dietary, temperature, shelf_life, storage, daily_stock, stock_remaining, stock_reset_at",
      )
      .eq("category", category)
      .in("status", ["active", "sold_out"])
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    // Each size's own stock comes with the sizes. Without database update 040 those columns do not exist: ask again plainly.
    (async () => {
      const cols = "item_name, variant_id, label, price_inr, sort_order, is_available, category, image_url, image_alt";
      const withStock = await supabase.from("product_variants").select(`${cols}, daily_stock, stock_remaining, stock_reset_at`).ilike("category", category);
      return withStock.error ? supabase.from("product_variants").select(cols).ilike("category", category) : withStock;
    })(),
  ]);
  // A failed load returns null (the caller keeps what it already has). A successful load with zero rows means the
  // owner deleted/hid everything: that is a real, empty menu.
  if (error || vErr || !products) return null;

  const rows = products as ProductRow[];
  const vs = (variants ?? []) as VariantRow[];
  const menu: MenuItem[] = rows.map((p) => {
    const mine = vs.filter((v) => v.item_name.toLowerCase() === p.name.toLowerCase());
    // Allergen text: the detailed wording when there is one, otherwise the plain icon names.
    const detailed = (p.allergen_notes ?? "")
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);
    const allergens = detailed.length > 0 ? detailed : (p.allergens ?? []).map((a) => a.charAt(0).toUpperCase() + a.slice(1));
    // Stock is kept per size once database update 040 is in. Before it, one number for the whole item is used.
    const sizesHaveStock = mine.some((v) => "daily_stock" in v);
    const variantList = mine
      .filter((v) => v.is_available)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((v) => ({
        id: v.variant_id,
        label: (v.label ?? "").trim() || (v.variant_id === "std" ? "" : v.variant_id),
        amount: v.price_inr,
        image: v.image_url ?? undefined,
        imageAlt: v.image_alt ?? undefined,
        stockLeft: sizesHaveStock ? stockLeftToday(v) : undefined,
      }));
    const itemLeft = sizesHaveStock ? null : stockLeftToday(p);
    // Sold out only when every size you can order is out of stock.
    const everySizeOut = sizesHaveStock && variantList.length > 0 && variantList.every((v) => v.stockLeft !== null && v.stockLeft !== undefined && v.stockLeft <= 0);
    return {
      name: p.name,
      description: p.description ?? "",
      ingredients: p.ingredients ?? [],
      allergens,
      price: priceText(mine, p.price_label),
      variants: variantList.length > 0 ? variantList : undefined,
      topping: p.topping ?? undefined,
      weight: p.weight ?? undefined,
      image: p.image_url ?? undefined,
      imageAlt: p.image_alt ?? undefined,
      stockLeft: itemLeft,
      soldOut: p.status === "sold_out" || (mine.length > 0 && variantList.length === 0) || everySizeOut || (itemLeft !== null && itemLeft <= 0),
    };
  });

  const defaults: MenuDefaults = {
    dietary: common(rows.map((r) => (r.dietary && r.dietary.length ? r.dietary : null)), (v) => v.join("|")),
    temperature: common(rows.map((r) => r.temperature), (v) => v),
    shelfLife: common(rows.map((r) => r.shelf_life), (v) => v),
    storage: common(rows.map((r) => r.storage), (v) => v),
  };
  return { menu, defaults };
}

// Remembered for the visit, so moving between the Kunafa and Baklava pages does not flash or wait again.
const memo = new Map<Category, WebsiteMenu>();

export function useWebsiteMenu(category: Category): WebsiteMenu {
  const [state, setState] = useState<WebsiteMenu>(() => memo.get(category) ?? { menu: [], defaults: {}, loading: true });

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      let next: WebsiteMenu | null = null;
      try {
        const live = await loadLive(category);
        if (live) next = { ...live, loading: false };
      } catch {
        /* handled below */
      }
      // Could not load: keep the last good menu of this visit, or show an empty one (never made-up items).
      if (!next) next = memo.get(category) ?? { menu: [], defaults: {}, loading: false };
      next = { ...next, loading: false };
      memo.set(category, next);
      // The cart and the add buttons read today's stock from here.
      setStockLeft(next.menu);
      if (alive) setState(next);
    };
    void refresh();

    // A menu edit, a delete or a price change shows up without a refresh.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 500);
    };
    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel(`site-menu-${category}-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "products" }, soon)
        .on("postgres_changes", { event: "*", schema: "public", table: "product_variants" }, soon)
        .subscribe();
    } catch {
      /* the menu still loads once per visit */
    }
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [category]);

  return state;
}
