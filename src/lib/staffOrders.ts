/**
 * Orders taken by staff for phone and walk-in customers (database update 036).
 * The server builds the order from the real menu, delivery-fee and tax settings, so the totals shown here are only
 * a preview that follows the same rules.
 */
import { supabase } from "./supabase";
import { rpcOnce } from "./requestKey";
import { previewDeliveryFee, previewTax, type StoreSettings } from "./settings";
import type { CustomerAddress } from "./types";
import { stockLeftToday } from "./variantStock";

/** `left` = portions of THIS size left today (null = no daily limit for it). */
export type StaffMenuVariant = { variantId: string; label: string; price: number; available: boolean; left: number | null };
export type StaffMenuItem = {
  key: string;
  category: string;
  name: string;
  /** Sold out for today (menu switch, or the daily portions are used up). */
  soldOut: boolean;
  /** The fewest portions left among its sizes that can still be ordered (null = none of them has a daily limit). */
  left: number | null;
  /** Photo for the item tile (the item's own photo, else its first size's photo), or null. */
  image: string | null;
  variants: StaffMenuVariant[];
};

type ProductRow = {
  name: string;
  category: string;
  status: string;
  image_url: string | null;
  daily_stock: number | null;
  stock_remaining: number | null;
  stock_reset_at: string | null;
};
type VariantRow = {
  item_name: string;
  variant_id: string;
  label: string | null;
  price_inr: number;
  sort_order: number;
  is_available: boolean;
  category: string;
  image_url: string | null;
  // Stock of this size (database update 040); absent before that update.
  daily_stock?: number | null;
  stock_remaining?: number | null;
  stock_reset_at?: string | null;
};

/** The live menu as staff need it: every item that is on sale, with its sizes and prices. */
export async function fetchStaffMenu(): Promise<StaffMenuItem[]> {
  const [{ data: products, error }, { data: variants, error: vErr }] = await Promise.all([
    supabase
      .from("products")
      .select("name, category, status, image_url, daily_stock, stock_remaining, stock_reset_at")
      .in("status", ["active", "sold_out"])
      .order("category", { ascending: true })
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    // Ask for each size's own stock; if database update 040 has not been run, fall back to the plain list.
    (async () => {
      const cols = "item_name, variant_id, label, price_inr, sort_order, is_available, category, image_url";
      const withStock = await supabase.from("product_variants").select(`${cols}, daily_stock, stock_remaining, stock_reset_at`);
      return withStock.error ? supabase.from("product_variants").select(cols) : withStock;
    })(),
  ]);
  if (error || vErr || !products) throw new Error("Could not load the menu. Please try again.");
  const vs = (variants ?? []) as VariantRow[];
  return (products as ProductRow[])
    .map((p) => {
      const mine = vs
        .filter((v) => v.item_name.toLowerCase() === p.name.toLowerCase() && v.category.toLowerCase() === p.category.toLowerCase())
        .sort((a, b) => a.sort_order - b.sort_order);
      // Stock is per size. An old item with no sizes carrying stock still uses the item's own number.
      const sizesHaveStock = mine.some((v) => "daily_stock" in v);
      const itemLeft = sizesHaveStock ? null : stockLeftToday(p);
      const list: StaffMenuVariant[] = mine.map((v) => ({
        variantId: v.variant_id,
        label: v.variant_id === "std" ? "" : (v.label || v.variant_id),
        price: Number(v.price_inr),
        available: v.is_available,
        left: sizesHaveStock ? stockLeftToday(v) : itemLeft,
      }));
      const orderable = list.filter((v) => v.available);
      const lefts = orderable.map((v) => v.left).filter((n): n is number => n !== null && n > 0);
      const left = lefts.length > 0 ? Math.min(...lefts) : null;
      const allOut = orderable.length > 0 && orderable.every((v) => v.left !== null && v.left <= 0);
      return {
        key: `${p.category}::${p.name}`,
        category: p.category,
        name: p.name,
        soldOut: p.status === "sold_out" || list.every((v) => !v.available) || allOut,
        left,
        image: p.image_url || mine.find((v) => v.image_url)?.image_url || null,
        variants: list,
      } satisfies StaffMenuItem;
    })
    .filter((i) => i.variants.length > 0);
}

/** A delivery address staff can tap to fill in: from a website customer's saved addresses or from an earlier order. */
export type SavedAddress = {
  id: string;
  label: string;
  flat: string;
  building: string;
  street: string;
  area: string;
  city: string;
  pincode: string;
  instructions: string;
};

export type FoundCustomer = {
  /** The website account, or null for a customer who has only ever ordered by phone or at the store. */
  id: string | null;
  name: string;
  phone: string;
  kind: "account" | "past";
  addresses: SavedAddress[];
};

const digits = (s: string) => s.replace(/\D/g, "");
/** Same person, whatever the formatting: compare the last 10 digits. */
const phoneKey = (s: string) => digits(s).slice(-10);

const fromProfileAddress = (a: CustomerAddress): SavedAddress => ({
  id: a.id,
  label: a.label || "Saved address",
  flat: a.flat ?? "",
  building: a.building ?? "",
  street: a.street ?? "",
  area: a.area ?? "",
  city: a.city ?? "",
  pincode: a.pincode ?? "",
  instructions: a.instructions ?? "",
});

const addressKey = (a: SavedAddress) => [a.flat, a.building, a.street, a.area, a.pincode].join("|").toLowerCase().replace(/\s+/g, " ").trim();
const addressText = (a: SavedAddress) => [a.flat, a.building, a.street, a.area].filter(Boolean).join(", ");

/**
 * Finds a returning customer by phone number (any part) or name, so staff do not retype anything.
 * Looks at website accounts AND at earlier orders, so a customer who only ever phoned or walked in is remembered too,
 * with the delivery addresses of their previous orders (most recent first).
 */
export async function findCustomers(query: string): Promise<FoundCustomer[]> {
  const q = query.trim();
  if (q.length < 3) return [];
  const d = digits(q);
  const nameLike = q.replace(/[%,()]/g, "");
  const profileFilter = d.length >= 3 ? `phone.ilike.%${d.split("").join("%")}%,name.ilike.%${nameLike}%` : `name.ilike.%${nameLike}%`;
  const orderFilter = d.length >= 3 ? `customer_phone.ilike.%${d.split("").join("%")}%,customer_name.ilike.%${nameLike}%` : `customer_name.ilike.%${nameLike}%`;

  const [{ data: profiles }, { data: past }] = await Promise.all([
    supabase.from("customer_profiles").select("id, name, phone").or(profileFilter).limit(6),
    supabase
      .from("orders")
      .select("customer_name, customer_phone, delivery_type, address_snapshot, created_at")
      .or(orderFilter)
      .neq("status", "cancelled")
      .order("created_at", { ascending: false })
      .limit(80),
  ]);

  const byKey = new Map<string, FoundCustomer>();
  const add = (c: FoundCustomer, addrs: SavedAddress[]) => {
    const key = phoneKey(c.phone) || `name:${c.name.toLowerCase()}`;
    const existing = byKey.get(key);
    const target = existing ?? c;
    const seen = new Set(target.addresses.map(addressKey));
    for (const a of addrs) {
      if (!addressText(a) || seen.has(addressKey(a))) continue;
      seen.add(addressKey(a));
      target.addresses.push(a);
    }
    if (!existing) byKey.set(key, target);
  };

  // Website customers first: their saved addresses come before addresses taken from old orders.
  const ids = (profiles ?? []).map((c) => c.id as string);
  const { data: saved } = ids.length ? await supabase.from("customer_addresses").select("*").in("customer_id", ids) : { data: [] };
  for (const c of profiles ?? []) {
    const mine = ((saved ?? []) as CustomerAddress[])
      .filter((a) => a.customer_id === c.id)
      .sort((x, y) => Number(y.is_default) - Number(x.is_default))
      .map(fromProfileAddress);
    add({ id: c.id as string, name: c.name as string, phone: c.phone as string, kind: "account", addresses: [] }, mine);
  }

  // Earlier orders (newest first): the name they gave and where they had it delivered.
  for (const o of (past ?? []) as { customer_name: string; customer_phone: string; delivery_type: string; address_snapshot: Partial<CustomerAddress> | null }[]) {
    if (!o.customer_phone || !digits(o.customer_phone)) continue;
    const snap = o.address_snapshot;
    const addr: SavedAddress[] =
      o.delivery_type === "delivery" && snap
        ? [
            {
              id: `order-${o.customer_phone}-${(snap.flat ?? "") + (snap.street ?? "")}`,
              label: "",
              flat: snap.flat ?? "",
              building: snap.building ?? "",
              street: snap.street ?? "",
              area: snap.area ?? "",
              city: snap.city ?? "",
              pincode: snap.pincode ?? "",
              instructions: snap.instructions ?? "",
            },
          ]
        : [];
    add({ id: null, name: o.customer_name, phone: o.customer_phone, kind: "past", addresses: [] }, addr);
  }

  return [...byKey.values()]
    .map((c) => ({
      ...c,
      // Past-order addresses get a short label made from the address itself; keep at most 4.
      addresses: c.addresses.slice(0, 4).map((a) => ({ ...a, label: a.label || addressText(a).slice(0, 28) || "Earlier address" })),
    }))
    .slice(0, 6);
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
  /** How long the kitchen will take. When set the order is accepted straight away and the kitchen pop-up does not ask again. */
  prep_minutes: number | null;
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
  /** True when the order was accepted at once because a preparation time was given (database update 038). */
  accepted?: boolean;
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
  const { data, error } = await rpcOnce("create_staff_order", { p: input });
  if (error) throw new Error(friendlyStaffOrderError(error));
  return data as StaffOrderResult;
}
