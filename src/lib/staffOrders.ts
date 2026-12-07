/**
 * Orders taken by staff for phone and walk-in customers (database update 036).
 * The server builds the order from the real menu, delivery-fee and tax settings, so the totals shown here are only
 * a preview that follows the same rules.
 */
import { supabase } from "./supabase";
import { previewDeliveryFee, previewTax, type StoreSettings } from "./settings";
import type { CustomerAddress } from "./types";

export type StaffMenuVariant = { variantId: string; label: string; price: number; available: boolean };
export type StaffMenuItem = {
  key: string;
  category: string;
  name: string;
  /** Sold out for today (menu switch, or the daily portions are used up). */
  soldOut: boolean;
  /** Portions left today when the item has a daily limit. */
  left: number | null;
  variants: StaffMenuVariant[];
};

type ProductRow = {
  name: string;
  category: string;
  status: string;
  daily_stock: number | null;
  stock_remaining: number | null;
  stock_reset_at: string | null;
};
type VariantRow = { item_name: string; variant_id: string; label: string | null; price_inr: number; sort_order: number; is_available: boolean; category: string };

const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** The live menu as staff need it: every item that is on sale, with its sizes and prices. */
export async function fetchStaffMenu(): Promise<StaffMenuItem[]> {
  const [{ data: products, error }, { data: variants, error: vErr }] = await Promise.all([
    supabase
      .from("products")
      .select("name, category, status, daily_stock, stock_remaining, stock_reset_at")
      .in("status", ["active", "sold_out"])
      .order("category", { ascending: true })
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase.from("product_variants").select("item_name, variant_id, label, price_inr, sort_order, is_available, category"),
  ]);
  if (error || vErr || !products) throw new Error("Could not load the menu. Please try again.");
  const vs = (variants ?? []) as VariantRow[];
  return (products as ProductRow[])
    .map((p) => {
      const mine = vs
        .filter((v) => v.item_name.toLowerCase() === p.name.toLowerCase() && v.category.toLowerCase() === p.category.toLowerCase())
        .sort((a, b) => a.sort_order - b.sort_order);
      let left: number | null = null;
      if (p.daily_stock !== null) {
        const newDay = !p.stock_reset_at || new Date(p.stock_reset_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) < todayIst();
        left = newDay ? p.daily_stock : (p.stock_remaining ?? p.daily_stock);
      }
      const list: StaffMenuVariant[] = mine.map((v) => ({
        variantId: v.variant_id,
        label: v.variant_id === "std" ? "" : (v.label || v.variant_id),
        price: Number(v.price_inr),
        available: v.is_available,
      }));
      return {
        key: `${p.category}::${p.name}`,
        category: p.category,
        name: p.name,
        soldOut: p.status === "sold_out" || list.every((v) => !v.available) || (left !== null && left <= 0),
        left,
        variants: list,
      } satisfies StaffMenuItem;
    })
    .filter((i) => i.variants.length > 0);
}

export type FoundCustomer = {
  id: string;
  name: string;
  phone: string;
  addresses: CustomerAddress[];
};

const digits = (s: string) => s.replace(/\D/g, "");

/** Finds website customers by phone number (any part) or name, so a returning customer fills in by itself. */
export async function findCustomers(query: string): Promise<FoundCustomer[]> {
  const q = query.trim();
  if (q.length < 3) return [];
  const d = digits(q);
  const filter = d.length >= 3 ? `phone.ilike.%${d.split("").join("%")}%,name.ilike.%${q.replace(/[%,]/g, "")}%` : `name.ilike.%${q.replace(/[%,]/g, "")}%`;
  const { data, error } = await supabase.from("customer_profiles").select("id, name, phone").or(filter).limit(6);
  if (error || !data || data.length === 0) return [];
  const ids = data.map((c) => c.id as string);
  const { data: addr } = await supabase.from("customer_addresses").select("*").in("customer_id", ids);
  const byCustomer = new Map<string, CustomerAddress[]>();
  for (const a of (addr ?? []) as CustomerAddress[]) {
    byCustomer.set(a.customer_id, [...(byCustomer.get(a.customer_id) ?? []), a]);
  }
  return data.map((c) => ({
    id: c.id as string,
    name: c.name as string,
    phone: c.phone as string,
    addresses: (byCustomer.get(c.id as string) ?? []).sort((a, b) => Number(b.is_default) - Number(a.is_default)),
  }));
}

export type DiscountKind = "amount" | "percent";

/** Totals shown while staff build the order. Same rules as the server: the discount comes off before tax. */
export function previewStaffTotals(
  subtotal: number,
  discountKind: DiscountKind,
  discountValue: number,
  deliveryType: "delivery" | "pickup",
  waiveDelivery: boolean,
  s: StoreSettings,
) {
  let discount = 0;
  if (discountValue > 0) {
    discount = discountKind === "percent" ? Math.round((subtotal * Math.min(100, discountValue)) / 100) : Math.round(discountValue);
    discount = Math.min(discount, subtotal);
  }
  const base = subtotal - discount;
  const deliveryFee = waiveDelivery ? 0 : previewDeliveryFee(subtotal, deliveryType, s);
  const tax = previewTax(base, s);
  const total = base + deliveryFee + (tax.inclusive ? 0 : tax.tax);
  return { discount, deliveryFee, tax, total };
}

export type StaffOrderInput = {
  items: { category: string; name: string; variant_id: string; variant: string; qty: number; note?: string }[];
  delivery_type: "pickup" | "delivery";
  source: "phone" | "walk_in";
  customer_name: string;
  customer_phone: string;
  customer_id: string | null;
  address: Record<string, string | null> | null;
  notes: string;
  needed_by: string | null;
  discount_kind: DiscountKind | null;
  discount_value: number;
  discount_reason: string;
  waive_delivery: boolean;
  pay_now: boolean;
  paid_via: "cash" | "upi" | null;
};

export type StaffOrderResult = {
  order_id: string;
  order_number: string;
  total_inr: number;
  discount_inr: number;
  paid: boolean;
};

export function friendlyStaffOrderError(err: unknown): string {
  const e = err as { message?: string; code?: string } | null;
  const msg = e?.message ?? "";
  if (e?.code === "PGRST202" || e?.code === "42883" || /Could not find the function/i.test(msg)) {
    return "Staff orders are not set up yet. Run the database update 036_staff_orders.sql in Supabase.";
  }
  return msg || "Could not save the order. Please try again.";
}

export async function createStaffOrder(input: StaffOrderInput): Promise<StaffOrderResult> {
  const { data, error } = await supabase.rpc("create_staff_order", { p: input });
  if (error) throw new Error(friendlyStaffOrderError(error));
  return data as StaffOrderResult;
}
