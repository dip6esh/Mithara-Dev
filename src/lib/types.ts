export type ProductCategory = "kunafa" | "baklava" | "gelato";

export type ProductStatus = "active" | "sold_out" | "hidden" | "draft" | "deleted";

export type Product = {
  id: string;
  slug: string;
  category: ProductCategory;
  name: string;
  description: string | null;
  image_url: string | null;
  price_label: string | null;
  is_available: boolean;
  is_featured: boolean;
  sort_order: number;
  allergens: string[];
  /** Website detail fields (migration 004). Optional so older rows / un-migrated DBs still type-check. */
  ingredients?: string[] | null;
  topping?: string | null;
  weight?: string | null;
  allergen_notes?: string | null;
  dietary?: string[] | null;
  temperature?: string | null;
  shelf_life?: string | null;
  storage?: string | null;
  image_alt?: string | null;
  status: ProductStatus;
  daily_stock: number | null;
  stock_remaining: number | null;
  stock_reset_at: string | null;
  /** Migration 009. Warn when stock_remaining is at or below this. null / missing = no alert. */
  low_stock_alert_at?: number | null;
  created_at: string;
  updated_at: string;
};

export type ProductVariant = {
  id: string;
  product_id: string | null;
  category: string;
  item_name: string;
  variant_id: string;
  label: string | null;
  price_inr: number;
  is_available: boolean;
  sort_order: number;
  /** Optional photo for this variant (migration 031). Empty = show the item's main photo. */
  image_url?: string | null;
  image_alt?: string | null;
  /** Variant details (migration 034). Empty = use the item's own value. */
  quantity_label?: string | null;
  weight?: string | null;
  ingredients?: string[] | null;
  allergens?: string[] | null;
  allergen_notes?: string | null;
  /** Migration 040: stock is kept per pack size. daily_stock null = unlimited. Missing = update 040 not run yet. */
  daily_stock?: number | null;
  stock_remaining?: number | null;
  stock_reset_at?: string | null;
  low_stock_alert_at?: number | null;
  created_at: string;
  updated_at: string;
};

export type CustomerProfile = {
  id: string;
  name: string;
  phone: string;
  created_at: string;
  updated_at: string;
};

export type CustomerAddress = {
  id: string;
  customer_id: string;
  label: string;
  recipient_name: string | null;
  phone: string | null;
  flat: string | null;
  building: string | null;
  street: string | null;
  area: string | null;
  city: string | null;
  pincode: string | null;
  instructions: string | null;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

/**
 * Simple order flow:  new ("Order received")  ->  completed ("Handed over")  |  cancelled.
 * "pending_payment" only exists while a customer is paying online and is hidden from the kitchen.
 */
export type OrderStatus = "pending_payment" | "new" | "completed" | "cancelled";

/**
 * Kitchen Display progress, only meaningful while status === "new" (migration 012).
 * Kept apart from OrderStatus so revenue, invoices and stock never depend on it.
 * null / missing = nothing started yet (same as "new").
 */
export type KitchenStatus = "new" | "preparing" | "ready";

export type PaymentStatus = "unpaid" | "partial" | "paid";

/** What the customer chose at checkout. "cash" means pay at handover (cash or UPI). */
export type PaymentMethod = "cash" | "upi" | "card" | "other";

/** How the money was actually received. */
export type PaidVia = "cash" | "upi" | "card";

/** "demo" = simulated online payment; "live" = real money (cash at handover, or a real gateway later). */
export type PaymentMode = "demo" | "live";

export type DeliveryType = "delivery" | "pickup";

export type OrderItem = {
  id: string;
  order_id: string;
  product_id: string | null;
  name: string;
  variant: string | null;
  unit_price: number;
  qty: number;
  note: string | null;
  /** When the kitchen ticked this item off as prepared (empty = not done yet). Needs migration 015. */
  prepared_at?: string | null;
  /** Fixed position within the order (migration 016): items are shown in this order. */
  seq?: number | null;
  created_at: string;
};

/** Where an order came from (database update 036). Website orders are placed by the customer; the others are taken by staff. */
export type OrderSource = "website" | "phone" | "walk_in";

export type Order = {
  /** Database update 036: where the order came from, an optional "needed by" time, a discount and who took it. */
  source?: OrderSource;
  needed_by?: string | null;
  discount_inr?: number;
  discount_reason?: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  /** A free replacement order (database update 018): not a sale, no invoice. */
  is_replacement?: boolean;
  replacement_of_order_id?: string | null;
  /** The new order of an exchange (database update 019): a normal sale at its real price, settled against a credit note. */
  is_exchange?: boolean;
  exchange_of_order_id?: string | null;
  id: string;
  order_number: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  status: OrderStatus;
  payment_status: PaymentStatus;
  payment_method: PaymentMethod;
  payment_mode: PaymentMode;
  /** Set when the order is paid (online at checkout, or at handover). Migration 005. */
  paid_via?: PaidVia | null;
  paid_at?: string | null;
  /** Kitchen Display progress (migration 012). Optional so un-migrated DBs still type-check. */
  kitchen_status?: KitchenStatus | null;
  kitchen_status_at?: string | null;
  /** Kitchen accepted the order and gave a preparation time (migration 027). null = not accepted yet. */
  accepted_at?: string | null;
  prep_minutes?: number | null;
  /** accepted time + prep_minutes: the "ready in about ..." moment. */
  ready_by?: string | null;
  /** Set when anyone on the team acknowledged the new-order pop-up (migration 013). */
  alert_seen_at?: string | null;
  /** The delivery person who tapped "I'll deliver this" (migration 022). */
  out_for_delivery_by?: string | null;
  out_for_delivery_by_name?: string | null;
  out_for_delivery_at?: string | null;
  /** When the kitchen marked the order ready / when it was handed over (migration 024). */
  ready_at?: string | null;
  delivered_at?: string | null;
  delivery_type: DeliveryType;
  address_snapshot: Partial<CustomerAddress> | null;
  notes: string | null;
  admin_notes: string | null;
  subtotal_inr: number;
  delivery_fee_inr: number;
  /** Tax recorded on the order (migration 007). Optional so older rows / un-migrated DBs still type-check. */
  tax_inr?: number;
  tax_rate?: number;
  tax_label?: string | null;
  tax_inclusive?: boolean;
  total_inr: number;
  created_at: string;
  updated_at: string;
  order_items?: OrderItem[];
};

export type SiteSettings = {
  whatsapp_number: string;
  whatsapp_display: string;
  holiday_mode: boolean;
  holiday_message: string;
  banner_enabled: boolean;
  banner_text: string;
  delivery_fee_flat?: number;
  free_delivery_above?: number;
  order_cutoff_time?: string;
  order_reopen_time?: string;
  payment_mode?: PaymentMode;
  tax_enabled?: boolean;
  tax_rate_percent?: number;
  tax_label?: string;
  tax_inclusive?: boolean;
};
