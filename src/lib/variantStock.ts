import type { Product, ProductVariant } from "./types";

/**
 * Daily stock is kept per pack size (variant), database update 040. These helpers read it the same way the
 * database does, so the Menu, Dashboard, alerts, staff orders and the website all agree.
 */
type StockLike = { daily_stock?: number | null; stock_remaining?: number | null; stock_reset_at?: string | null };

const istDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Portions left today, or null when there is no daily limit. A count from an earlier day is full again (like the database). */
export function stockLeftToday(s: StockLike): number | null {
  if (s.daily_stock === null || s.daily_stock === undefined) return null;
  const newDay = !s.stock_reset_at || istDay(new Date(s.stock_reset_at)) < istDay(new Date());
  return Math.max(0, newDay ? s.daily_stock : (s.stock_remaining ?? s.daily_stock));
}

export type StockLevel = "out" | "low" | "ok" | "unlimited";
export type StockMeter = { level: StockLevel; left: number; limit: number; pct: number };

export function stockMeterOf(s: StockLike): StockMeter {
  const left = stockLeftToday(s);
  if (left === null || s.daily_stock === null || s.daily_stock === undefined) return { level: "unlimited", left: 0, limit: 0, pct: 100 };
  if (left <= 0) return { level: "out", left: 0, limit: s.daily_stock, pct: 0 };
  const pct = Math.min(100, Math.round((left / (s.daily_stock || 1)) * 100));
  return { level: pct <= 25 ? "low" : "ok", left, limit: s.daily_stock, pct };
}

/** The variants (pack sizes) of one menu item. */
export function variantsOf(p: Pick<Product, "id" | "name" | "category">, all: ProductVariant[]): ProductVariant[] {
  return all
    .filter(
      (v) =>
        v.product_id === p.id ||
        (!v.product_id && v.item_name.toLowerCase() === p.name.toLowerCase() && v.category.toLowerCase() === p.category.toLowerCase()),
    )
    .sort((a, b) => a.sort_order - b.sort_order);
}

/** The name staff and customers know a pack size by: "6 pc", or "" for a single-price item. */
export const sizeLabelOf = (v: Pick<ProductVariant, "label" | "variant_id">) =>
  v.variant_id === "std" ? "" : (v.label ?? "").trim() || v.variant_id;

export type SizeStock = StockMeter & { id: string; label: string; alertAt: number | null };
export type ProductStock = {
  /** The worst state among the sizes that have a limit: out = every orderable size is out. */
  level: StockLevel;
  /** The sizes that have a daily limit (empty = nothing is limited). */
  sizes: SizeStock[];
  /** True while the database is still on the old one-number-per-item model (update 040 not run). */
  legacy: boolean;
  /** How many sizes can be ordered at all (limited or not), so a card can say "2 other sizes unlimited". */
  totalSizes: number;
};

/** Stock of a menu item, from its sizes. An item with no variant stock data falls back to the item's own old numbers. */
export function productStockOf(p: Product, all: ProductVariant[]): ProductStock {
  const vs = variantsOf(p, all);
  const hasVariantStock = vs.some((v) => "daily_stock" in v);
  if (vs.length === 0 || !hasVariantStock) {
    const m = stockMeterOf(p);
    return { level: m.level, legacy: true, totalSizes: 1, sizes: m.level === "unlimited" ? [] : [{ ...m, id: p.id, label: "", alertAt: p.low_stock_alert_at ?? null }] };
  }
  const orderable = vs.filter((v) => v.is_available);
  const sizes: SizeStock[] = vs
    .filter((v) => v.is_available && v.daily_stock !== null && v.daily_stock !== undefined)
    .map((v) => ({ ...stockMeterOf(v), id: v.id, label: sizeLabelOf(v), alertAt: v.low_stock_alert_at ?? null }));
  let level: StockLevel = "unlimited";
  if (sizes.length > 0) {
    if (orderable.length > 0 && sizes.length === orderable.length && sizes.every((s) => s.level === "out")) level = "out";
    else if (sizes.some((s) => s.level === "out" || s.level === "low")) level = "low";
    else level = "ok";
  }
  return { level, sizes, legacy: false, totalSizes: Math.max(1, orderable.length) };
}
