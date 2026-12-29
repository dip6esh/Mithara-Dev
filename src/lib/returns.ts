/**
 * Returns, refunds and credit notes (database migration 017).
 *
 * A "return case" is raised on a paid, handed-over order: why, which items, how much. The refund is then paid
 * (now, or later) and a numbered credit note is issued. The original invoice is never erased.
 * All writes go through database functions that check the rules; the app only calls them and reads the results.
 */
import { supabase } from "./supabase";
import { rpcOnce } from "./requestKey";
import type { Order } from "./types";
import { TONE } from "./adminTones";

export type ReturnReason = "wrong_item" | "damaged" | "quality" | "stale" | "contaminated" | "missing_item";

export const RETURN_REASONS: Array<{ value: ReturnReason; label: string; hint: string }> = [
  { value: "wrong_item", label: "Wrong item", hint: "Not what the customer ordered" },
  { value: "damaged", label: "Damaged", hint: "Broken, spilled or crushed" },
  { value: "quality", label: "Quality issue", hint: "Not up to standard" },
  { value: "stale", label: "Stale", hint: "Not fresh" },
  { value: "contaminated", label: "Foul smell / contaminated", hint: "Smells off or has something in it" },
  { value: "missing_item", label: "Missing item", hint: "Something was left out" },
];

export const REASON_LABEL: Record<ReturnReason, string> = Object.fromEntries(
  RETURN_REASONS.map((r) => [r.value, r.label]),
) as Record<ReturnReason, string>;

export type RefundMethod = "cash" | "upi" | "bank_transfer" | "card";

export const REFUND_METHODS: Array<{ value: RefundMethod; label: string; needsRef: boolean; refLabel: string }> = [
  { value: "cash", label: "Cash", needsRef: false, refLabel: "" },
  { value: "upi", label: "UPI", needsRef: true, refLabel: "UPI reference number" },
  { value: "bank_transfer", label: "Bank transfer", needsRef: true, refLabel: "Bank reference (UTR)" },
  { value: "card", label: "Card", needsRef: false, refLabel: "" },
];

export const METHOD_LABEL: Record<RefundMethod, string> = Object.fromEntries(
  REFUND_METHODS.map((m) => [m.value, m.label]),
) as Record<RefundMethod, string>;

export type ReturnStatus = "pending_refund" | "pending_replacement" | "pending_exchange" | "completed" | "cancelled";
export type ReturnResolution = "refund" | "replacement" | "exchange";
export type PickupStatus = "not_needed" | "pending" | "picked_up";

export const STATUS_LABEL: Record<ReturnStatus, string> = {
  pending_refund: "Refund pending",
  pending_replacement: "Replacement pending",
  pending_exchange: "Exchange pending",
  completed: "Done",
  cancelled: "Cancelled",
};

/**
 * What to call a return case. "Done" alone is ambiguous next to an order that says "Handed over", so a finished
 * case says what actually happened: Refunded / Replaced / Exchanged.
 */
export function caseStatusLabel(c: { status: ReturnStatus; resolution?: ReturnResolution | null }): string {
  if (c.status === "completed") {
    if (c.resolution === "replacement") return "Replaced";
    if (c.resolution === "exchange") return "Exchanged";
    return "Refunded";
  }
  return STATUS_LABEL[c.status];
}

/** Where a refund was paid from. "business" = the shop's own cash / UPI / bank; the rest = a delivery person at the door. */
export type PaidFrom = "business" | "delivery_cash" | "delivery_pocket" | "delivery_upi";
export const PAID_FROM_LABEL: Record<PaidFrom, string> = {
  business: "Shop",
  delivery_cash: "Delivery person · from cash collected",
  delivery_pocket: "Delivery person · own cash",
  delivery_upi: "Delivery person · personal UPI",
};

export type ReturnCaseItem = {
  id: string;
  return_id: string;
  order_item_id: string | null;
  name: string;
  variant: string | null;
  qty: number;
  unit_price: number;
  amount_inr: number;
};

export type OrderRefund = {
  id: string;
  return_id: string;
  amount_inr: number;
  method: RefundMethod;
  reference: string | null;
  paid_by_name: string | null;
  paid_at: string;
  notes: string | null;
  paid_from?: PaidFrom;
  settled_at?: string | null;
};

export type ReturnCase = {
  id: string;
  case_number: string;
  order_id: string;
  order_number: string;
  customer_name: string;
  reason: ReturnReason;
  notes: string | null;
  amount_inr: number;
  status: ReturnStatus;
  created_by_name: string | null;
  created_at: string;
  completed_at: string | null;
  cancelled_at: string | null;
  cancel_note: string | null;
  // Step 2 (database update 018). Missing on a database that only has 017.
  resolution?: ReturnResolution;
  pickup_required?: boolean;
  pickup_status?: PickupStatus;
  pickup_by?: string | null;
  pickup_by_name?: string | null;
  /** Database update 025: the store confirms the item arrived, and who brought it back. */
  received_at_store_at?: string | null;
  received_by_name?: string | null;
  brought_back_by_name?: string | null;
  pickup_at?: string | null;
  refund_at_door?: boolean;
  replacement_order_id?: string | null;
  customer_phone?: string | null;
  pickup_address?: string | null;
  replacement?: { order_number: string; status: string } | null;
  // Exchanges and replacement cost (database update 019)
  cost_inr?: number;
  exchange_order_id?: string | null;
  exchange_difference?: number | null;
  exchange_method?: RefundMethod | null;
  exchange_reference?: string | null;
  exchange_settled_by_name?: string | null;
  exchange_settled_at?: string | null;
  exchange?: { order_number: string; status: string; kitchen_status?: string | null; delivery_type?: string | null } | null;
  order_return_items?: ReturnCaseItem[];
  order_refunds?: OrderRefund[];
  credit_notes?: Array<{ id: string; credit_note_number: string }>;
};

const CASE_SELECT_BASE = "*, order_return_items(*), order_refunds(*), credit_notes(id, credit_note_number)";
// With replacement orders (database update 018). Falls back to the base list if 018 has not been run yet.
const CASE_SELECT_V2 = `${CASE_SELECT_BASE}, replacement:orders!replacement_order_id(order_number, status)`;
// With exchanges (database update 019). Falls back step by step if 018 / 019 have not been run yet.
const CASE_SELECT_V3 = `${CASE_SELECT_V2}, exchange:orders!exchange_order_id(order_number, status, kitchen_status, delivery_type)`;

async function selectCases(build: (select: string) => PromiseLike<{ data: unknown; error: unknown }>): Promise<ReturnCase[]> {
  let res = await build(CASE_SELECT_V3);
  if (res.error) res = await build(CASE_SELECT_V2);
  if (res.error) res = await build(CASE_SELECT_BASE);
  if (res.error) throw res.error;
  return (res.data as ReturnCase[]) ?? [];
}

export async function fetchReturnCases(limit = 300): Promise<ReturnCase[]> {
  return selectCases((sel) => supabase.from("order_returns").select(sel).order("created_at", { ascending: false }).limit(limit));
}

export async function fetchCasesForOrder(orderId: string): Promise<ReturnCase[]> {
  return selectCases((sel) =>
    supabase.from("order_returns").select(sel).eq("order_id", orderId).order("created_at", { ascending: false }),
  );
}

/** What the database says after recording / paying a refund. */
export type ReturnResult = {
  case_id: string;
  case_number: string;
  status: ReturnStatus;
  amount: number;
  credit_note_id?: string;
  credit_note_number?: string;
  resolution?: ReturnResolution;
  replacement_order_number?: string;
  pickup_required?: boolean;
  refund_at_door?: boolean;
  // exchange
  exchange_order_number?: string;
  credit_amount?: number;
  new_total?: number;
  difference?: number;
};

/** Turns a database error into something a shop worker can act on. */
export function friendlyReturnError(err: unknown): string {
  const e = err as { message?: string; code?: string } | null;
  const msg = e?.message ?? "";
  if (e?.code === "PGRST202" || e?.code === "42883" || /Could not find the function/i.test(msg)) {
    return "Refunds are not set up yet. Run the database update 017_returns_and_refunds.sql in Supabase.";
  }
  if (e?.code === "42P01" || e?.code === "PGRST205") {
    return "Refunds are not set up yet. Run the database update 017_returns_and_refunds.sql in Supabase.";
  }
  return msg || "Something went wrong. Please try again.";
}

export async function createReturnCase(input: {
  orderId: string;
  reason: ReturnReason;
  notes: string;
  items: Array<{ order_item_id: string; qty: number }>;
  amount: number;
  /** Give a method to pay the refund straight away; leave empty to pay later. */
  refundMethod?: RefundMethod | null;
  refundReference?: string;
  /** A replacement (same item, free) or an exchange (different item), collecting the old item, or paying the refund at the door. */
  resolution?: ReturnResolution;
  pickup?: boolean;
  refundAtDoor?: boolean;
  /** Exchange: the new item(s) with their real prices. */
  exchangeItems?: Array<{ name: string; variant?: string; qty: number; unit_price: number }>;
}): Promise<ReturnResult> {
  const params: Record<string, unknown> = {
    p_order_id: input.orderId,
    p_reason: input.reason,
    p_notes: input.notes,
    p_items: input.items,
    p_amount: input.resolution === "replacement" ? 0 : input.amount,
    p_refund_method: input.refundMethod ?? null,
    p_refund_reference: input.refundReference ?? null,
  };
  // Only send the step-2 options when they are used, so a refund still works on a database that only has 017.
  if (input.resolution === "replacement" || input.resolution === "exchange") params.p_resolution = input.resolution;
  if (input.pickup) params.p_pickup = true;
  if (input.refundAtDoor) params.p_refund_at_door = true;
  if (input.resolution === "exchange" && input.exchangeItems) params.p_exchange_items = input.exchangeItems;
  const { data, error } = await rpcOnce("create_return_case", params);
  if (error) throw new Error(friendlyReturnError(error));
  return data as ReturnResult;
}

export async function completeReturnRefund(input: {
  caseId: string;
  method: RefundMethod;
  reference?: string;
  notes?: string;
}): Promise<ReturnResult> {
  const { data, error } = await supabase.rpc("complete_return_refund", {
    p_case_id: input.caseId,
    p_method: input.method,
    p_reference: input.reference ?? null,
    p_notes: input.notes ?? null,
  });
  if (error) throw new Error(friendlyReturnError(error));
  return data as ReturnResult;
}

/* ---------------------- delivery pickups & settle-up (database update 018) ---------------------- */

export type PickupItem = { name: string; variant: string | null; qty: number };

export type PickupTask = {
  case_id: string;
  case_number: string;
  order_number: string;
  customer_name: string;
  customer_phone: string | null;
  address: string | null;
  reason: ReturnReason;
  notes: string | null;
  resolution: ReturnResolution;
  amount: number;
  refund_at_door: boolean;
  created_at: string;
  items: PickupItem[];
};

export type ReplacementPickup = { case_id: string; order_id: string; case_number: string; items: PickupItem[] };

/** An exchange on its way: the difference is settled, and the old item collected, when it is handed over. */
export type ExchangeJob = {
  case_id: string;
  order_id: string;
  case_number: string;
  difference: number;
  credit_amount: number;
  pickup_pending: boolean;
  items: PickupItem[];
};

export type PickupData = { tasks: PickupTask[]; replacement_pickups: ReplacementPickup[]; exchanges: ExchangeJob[] };

/** Jobs for the Deliveries page. Empty (not an error) when refunds step 2 is not installed yet. */
export async function fetchPickupData(): Promise<PickupData> {
  const { data, error } = await supabase.rpc("delivery_pickup_tasks");
  if (error || !data) return { tasks: [], replacement_pickups: [], exchanges: [] };
  const d = data as Partial<PickupData>;
  return {
    tasks: d.tasks ?? [],
    replacement_pickups: d.replacement_pickups ?? [],
    exchanges: (d.exchanges ?? []).map((x) => ({ ...x, difference: Number(x.difference) || 0, credit_amount: Number(x.credit_amount) || 0 })),
  };
}

export type DoorRefundSource = "delivery_cash" | "delivery_pocket" | "delivery_upi";

export const DOOR_REFUND_OPTIONS: Array<{ value: DoorRefundSource; label: string; hint: string }> = [
  { value: "delivery_cash", label: "Cash from what I collected", hint: "Deducted from the cash you hand in" },
  { value: "delivery_pocket", label: "My own cash", hint: "The shop pays you back" },
  { value: "delivery_upi", label: "My personal UPI", hint: "The shop pays you back" },
];

export async function completePickup(input: { caseId: string; refundFrom?: DoorRefundSource | null; reference?: string }) {
  const { data, error } = await supabase.rpc("delivery_complete_pickup", {
    p_case_id: input.caseId,
    p_refund_from: input.refundFrom ?? null,
    p_reference: input.reference?.trim() || null,
  });
  if (error) throw new Error(friendlyReturnError(error));
  return data as { case_id: string; picked_up: boolean };
}

/** Finish an exchange: record how the price difference was settled, hand the new order over, issue the credit note. */
export async function completeExchange(input: {
  caseId: string;
  method?: RefundMethod | null;
  reference?: string;
  paidFrom?: "business" | DoorRefundSource;
}) {
  const { data, error } = await supabase.rpc("complete_exchange", {
    p_case_id: input.caseId,
    p_method: input.method ?? null,
    p_reference: input.reference?.trim() || null,
    p_paid_from: input.paidFrom ?? "business",
  });
  if (error) throw new Error(friendlyReturnError(error));
  return data as { case_id: string; status: ReturnStatus; difference: number; credit_note_id: string; credit_note_number: string };
}

/** The exchange case for a given new order (used from the Orders page). */
export async function fetchExchangeCaseForOrder(orderId: string): Promise<ReturnCase | null> {
  const { data, error } = await supabase
    .from("order_returns")
    .select(CASE_SELECT_BASE)
    .eq("exchange_order_id", orderId)
    .maybeSingle();
  if (error) return null;
  return (data as ReturnCase) ?? null;
}

export type MenuChoice = { key: string; name: string; variant: string | null; price: number; category: string };

/** What can be chosen as the new item in an exchange: the available menu, with real prices. */
export async function fetchMenuChoices(): Promise<MenuChoice[]> {
  const { data, error } = await supabase
    .from("product_variants")
    .select("id, item_name, label, price_inr, category, is_available, sort_order")
    .eq("is_available", true)
    .order("category", { ascending: true })
    .order("sort_order", { ascending: true });
  if (error || !data) return [];
  return (data as Array<{ id: string; item_name: string; label: string | null; price_inr: number; category: string }>).map((v) => ({
    key: v.id,
    name: v.item_name,
    variant: v.label,
    price: Number(v.price_inr),
    category: v.category,
  }));
}

/* --------------------------- cost / item-sales helpers for Revenue --------------------------- */

/** Free replacements made since a date (what complaints cost, at selling price). Empty if not set up. */
export async function fetchReplacementCostSince(sinceIso: string | null, untilIso: string | null = null): Promise<{ count: number; total: number }> {
  let q = supabase.from("order_returns").select("cost_inr, created_at").eq("resolution", "replacement").neq("status", "cancelled");
  if (sinceIso) q = q.gte("created_at", sinceIso);
  if (untilIso) q = q.lt("created_at", untilIso);
  const { data, error } = await q.limit(5000);
  if (error || !data) return { count: 0, total: 0 };
  const rows = data as Array<{ cost_inr: number | null }>;
  return { count: rows.length, total: rows.reduce((s, r) => s + Number(r.cost_inr ?? 0), 0) };
}

export type ReturnedItemRow = { name: string; variant: string | null; qty: number; unit_price: number; completed_at: string };

/** Items taken back and refunded or exchanged (not free replacements) since a date, so item sales can net them out. */
export async function fetchReturnedItemsSince(sinceIso: string | null): Promise<ReturnedItemRow[]> {
  let q = supabase
    .from("order_return_items")
    .select("name, variant, qty, unit_price, order_returns!inner(status, resolution, completed_at)")
    .eq("order_returns.status", "completed")
    .in("order_returns.resolution", ["refund", "exchange"]);
  if (sinceIso) q = q.gte("order_returns.completed_at", sinceIso);
  const { data, error } = await q.limit(5000);
  if (error || !data) return [];
  return (data as unknown as Array<{ name: string; variant: string | null; qty: number; unit_price: number; order_returns: { completed_at: string } | { completed_at: string }[] }>).map((r) => {
    const oc = Array.isArray(r.order_returns) ? r.order_returns[0] : r.order_returns;
    return { name: r.name, variant: r.variant, qty: Number(r.qty), unit_price: Number(r.unit_price), completed_at: oc?.completed_at ?? "" };
  });
}

export type RefundBalance = { owed: number; cash_to_deduct: number; count: number };

export async function fetchMyRefundBalance(): Promise<RefundBalance> {
  const { data, error } = await supabase.rpc("my_refund_balance");
  if (error || !data) return { owed: 0, cash_to_deduct: 0, count: 0 };
  const d = data as RefundBalance;
  return { owed: Number(d.owed) || 0, cash_to_deduct: Number(d.cash_to_deduct) || 0, count: Number(d.count) || 0 };
}

export type DeliveryBalance = { user_id: string; name: string | null; owed: number; cash_to_deduct: number; count: number; since: string };

export async function fetchDeliveryBalances(): Promise<DeliveryBalance[]> {
  const { data, error } = await supabase.rpc("delivery_refund_balances");
  if (error || !data) return [];
  return (data as DeliveryBalance[]).map((b) => ({ ...b, owed: Number(b.owed), cash_to_deduct: Number(b.cash_to_deduct), count: Number(b.count) }));
}

export async function settleDeliveryRefunds(userId: string, note?: string) {
  const { data, error } = await supabase.rpc("settle_delivery_refunds", { p_user_id: userId, p_note: note?.trim() || null });
  if (error) throw new Error(friendlyReturnError(error));
  return data as { settlement_id: string; owed: number; cash_to_deduct: number; count: number };
}

export async function cancelReturnCase(caseId: string, note?: string): Promise<void> {
  const { error } = await supabase.rpc("cancel_return_case", { p_case_id: caseId, p_note: note ?? null });
  if (error) throw new Error(friendlyReturnError(error));
}

/* ------------------------------ amounts ------------------------------ */

/** Item value to refund for the chosen lines, plus tax when tax was added on top (same rule the database uses). */
export function suggestedRefund(order: Pick<Order, "tax_inclusive" | "tax_inr" | "tax_rate">, itemValue: number): number {
  const taxOnTop = !(order.tax_inclusive || !order.tax_inr);
  const factor = taxOnTop ? 1 + (order.tax_rate ?? 0) / 100 : 1;
  return Math.round(itemValue * factor * 100) / 100;
}

/** How many of each item can still be refunded (ordered minus already in a non-cancelled case). */
export function remainingQtyByItem(order: Pick<Order, "order_items">, cases: ReturnCase[]): Record<string, number> {
  const used: Record<string, number> = {};
  for (const c of cases) {
    if (c.status === "cancelled") continue;
    for (const i of c.order_return_items ?? []) {
      if (i.order_item_id) used[i.order_item_id] = (used[i.order_item_id] ?? 0) + i.qty;
    }
  }
  const out: Record<string, number> = {};
  for (const i of order.order_items ?? []) out[i.id] = Math.max(0, i.qty - (used[i.id] ?? 0));
  return out;
}

/** Order total minus everything already refunded or waiting to be refunded. */
export function refundableLeft(order: Pick<Order, "total_inr">, cases: ReturnCase[]): number {
  const taken = cases.filter((c) => c.status !== "cancelled").reduce((s, c) => s + Number(c.amount_inr), 0);
  return Math.max(0, Math.round((order.total_inr - taken) * 100) / 100);
}

/* ---------------------------- credit notes ---------------------------- */

export type CreditNoteData = {
  case_number: string;
  reason: ReturnReason;
  notes: string | null;
  seller: {
    name: string;
    address: string;
    state: string;
    state_code: string;
    gstin: string;
    fssai: string;
    hsn: string;
    phone: string;
    footer: string;
  };
  buyer: { name: string; phone: string; email: string | null };
  original_invoice: { number: string | null; date: string | null; doc_type: string | null; total: number | null };
  items: Array<{ name: string; variant: string | null; qty: number; unit_price: number; amount: number }>;
  amount: number;
  tax: {
    applied: boolean;
    label: string;
    rate: number | null;
    inclusive: boolean | null;
    taxable_value: number;
    cgst: number;
    sgst: number;
    total: number;
  };
  refund: { method: RefundMethod | null; reference: string | null; paid_at: string | null };
  /** Exchange credit notes: the credit is adjusted against this new order. */
  exchange?: {
    new_order_number: string;
    new_invoice_number: string | null;
    new_total: number;
    difference: number | null;
    method: RefundMethod | null;
    reference: string | null;
  } | null;
};

export type CreditNote = {
  id: string;
  credit_note_number: string;
  invoice_number: string | null;
  order_number: string;
  customer_name: string;
  is_test: boolean;
  total_inr: number;
  tax_inr: number;
  issued_at: string;
  data: CreditNoteData;
};

export async function fetchCreditNote(id: string): Promise<CreditNote | null> {
  const { data, error } = await supabase.from("credit_notes").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return (data as CreditNote) ?? null;
}

export const creditNoteHref = (id: string) => `/credit-note/${id}`;

/** Refund totals paid since a date (for revenue). Empty list if refunds are not set up or not allowed. */
export async function fetchRefundsSince(sinceIso: string | null): Promise<Array<{ total_inr: number; issued_at: string }>> {
  let q = supabase.from("credit_notes").select("total_inr, issued_at");
  if (sinceIso) q = q.gte("issued_at", sinceIso);
  const { data, error } = await q.order("issued_at", { ascending: true }).limit(5000);
  if (error) return []; // not set up yet, or this role cannot see them: revenue simply shows no refunds
  return ((data as Array<{ total_inr: number; issued_at: string }>) ?? []).map((r) => ({
    total_inr: Number(r.total_inr),
    issued_at: r.issued_at,
  }));
}

/* ---------------------- return pickups: back at the store, refund status (database update 025) ---------------------- */

/** The store confirms an old item arrived back, and records who brought it. */
export async function receiveReturnAtStore(input: { caseId: string; broughtBy?: string }) {
  const { data, error } = await supabase.rpc("receive_return_at_store", {
    p_case_id: input.caseId,
    p_brought_by: input.broughtBy?.trim() || null,
  });
  if (error) throw new Error(friendlyReturnError(error));
  return data as { case_id: string; received: boolean; brought_back_by: string };
}

/** A delivery person's own collected pickups. */
export type PickupHistoryRow = {
  case_id: string;
  case_number: string;
  order_number: string;
  customer_name: string;
  resolution: ReturnResolution;
  status: ReturnStatus;
  refund_at_door: boolean;
  pickup_at: string | null;
  received_at_store_at: string | null;
  brought_back_by_name: string | null;
  refund_method: RefundMethod | null;
  refund_paid_from: string | null;
};

export async function fetchMyPickupHistory(since: Date): Promise<PickupHistoryRow[]> {
  const { data, error } = await supabase.rpc("my_pickup_history", { p_since: since.toISOString() });
  if (error) throw error;
  return (data as PickupHistoryRow[]) ?? [];
}

export type RefundFacts = {
  resolution?: ReturnResolution;
  status: ReturnStatus;
  refund_at_door?: boolean;
  method?: RefundMethod | null;
  paid_from?: string | null;
};

/** One plain label for where a return's money stands. */
export function refundStatusOf(f: RefundFacts): { label: string; tone: "good" | "warn" | "neutral" } {
  if (f.status === "cancelled") return { label: "Cancelled", tone: "neutral" };
  if (f.resolution === "replacement") return { label: "No refund (replacement)", tone: "neutral" };
  if (f.resolution === "exchange") {
    return f.status === "completed" ? { label: "Exchange settled", tone: "good" } : { label: "Exchange pending", tone: "warn" };
  }
  if (f.status === "pending_refund") {
    return f.refund_at_door
      ? { label: "Refund to be paid on delivery", tone: "warn" }
      : { label: "Refund pending at the store", tone: "warn" };
  }
  const how = f.method ? ` · ${METHOD_LABEL[f.method]}` : "";
  return f.paid_from && f.paid_from !== "business"
    ? { label: `Refunded on delivery${how}`, tone: "good" }
    : { label: `Refunded by the store${how}`, tone: "good" };
}

export function refundFactsOf(c: ReturnCase): RefundFacts {
  const r = c.order_refunds?.[0];
  return { resolution: c.resolution, status: c.status, refund_at_door: c.refund_at_door, method: r?.method ?? null, paid_from: r?.paid_from ?? null };
}

export const REFUND_TONE_CLASS: Record<"good" | "warn" | "neutral", string> = {
  good: "text-emerald-700",
  warn: "text-amber-700",
  neutral: "text-muted-foreground",
};

/* ------------------- return summary per order (for the Orders screen) ------------------- */

/** What has happened to one order, boiled down for badges on the Orders list and the order window. */
export type OrderReturnSummary = {
  /** Money already paid back to the customer (completed refunds only). */
  refundedInr: number;
  /** Value taken back against a new order instead of being paid back (completed exchanges). */
  exchangeCreditInr: number;
  /** Refunds recorded but not paid yet. */
  refundPendingInr: number;
  refundPending: boolean;
  replacementPending: boolean;
  replacementDone: boolean;
  exchangePending: boolean;
  exchangeDone: boolean;
  /** An old item still has to be collected from the customer. */
  pickupPending: boolean;
  /** An old item has been collected but not yet received at the store. */
  awaitingStore?: boolean;
  /** Number of non-cancelled cases. */
  cases: number;
};

type SummaryRow = {
  order_id: string;
  status: ReturnStatus;
  amount_inr: number | string;
  resolution?: ReturnResolution | null;
  pickup_required?: boolean | null;
  pickup_status?: PickupStatus | null;
  received_at_store_at?: string | null;
};

/** One light query for every order's return state. Empty when returns are not set up or this role cannot see them. */
export async function fetchReturnSummaries(): Promise<Record<string, OrderReturnSummary>> {
  let res = await supabase
    .from("order_returns")
    .select("order_id, status, amount_inr, resolution, pickup_required, pickup_status, received_at_store_at")
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(2000);
  if (res.error) {
    // A database that only has update 017: no resolution / pickup columns yet.
    res = await supabase
      .from("order_returns")
      .select("order_id, status, amount_inr")
      .neq("status", "cancelled")
      .order("created_at", { ascending: false })
      .limit(2000);
  }
  if (res.error) return {};
  const out: Record<string, OrderReturnSummary> = {};
  for (const r of (res.data as unknown as SummaryRow[]) ?? []) {
    const s = (out[r.order_id] ??= {
      refundedInr: 0,
      exchangeCreditInr: 0,
      refundPendingInr: 0,
      refundPending: false,
      replacementPending: false,
      replacementDone: false,
      exchangePending: false,
      exchangeDone: false,
      pickupPending: false,
      cases: 0,
    });
    s.cases += 1;
    const resolution = r.resolution ?? "refund";
    const amount = Number(r.amount_inr) || 0;
    if (resolution === "replacement") {
      if (r.status === "pending_replacement") s.replacementPending = true;
      else if (r.status === "completed") s.replacementDone = true;
    } else if (resolution === "exchange") {
      if (r.status === "pending_exchange") s.exchangePending = true;
      else if (r.status === "completed") {
        s.exchangeDone = true;
        s.exchangeCreditInr += amount;
      }
    } else if (r.status === "completed") {
      s.refundedInr += amount;
    } else if (r.status === "pending_refund") {
      s.refundPending = true;
      s.refundPendingInr += amount;
    }
    if (r.pickup_required && r.pickup_status === "pending") s.pickupPending = true;
    if (r.pickup_required && r.pickup_status === "picked_up" && !r.received_at_store_at) s.awaitingStore = true;
  }
  return out;
}

export type ReturnBadge = { label: string; tone: "good" | "warn" | "info" };

/**
 * Short badges for the Orders screen, most important first. Money (refunded / refund due) is NOT a badge any more:
 * it is part of the order's payment label (see returnOutcomeOf), so the screen never shows "Paid" and "Refunded"
 * as two unrelated facts side by side.
 */
export function returnBadgesOf(s: OrderReturnSummary | undefined): ReturnBadge[] {
  if (!s || s.cases === 0) return [];
  const out: ReturnBadge[] = [];
  if (s.awaitingStore) out.push({ label: "Receive at store", tone: "warn" });
  if (s.replacementPending) out.push({ label: "Replacement pending", tone: "warn" });
  if (s.replacementDone) out.push({ label: "Replaced", tone: "info" });
  if (s.exchangePending) out.push({ label: "Exchange pending", tone: "warn" });
  if (s.pickupPending) out.push({ label: "Old item to collect", tone: "warn" });
  return out;
}

export const RETURN_BADGE_CLASS: Record<ReturnBadge["tone"], string> = {
  good: TONE.success,
  warn: TONE.warn,
  info: TONE.info,
};

/* ------------- one honest picture of an order after a return (Orders screen) ------------- */

export type OutcomeTone = "refunded" | "partial" | "due" | "exchanged" | "progress";

export type ReturnOutcome = {
  /** Replaces "Handed over" on the order while a return is open or finished. */
  statusLabel: string;
  /** Replaces the "Paid" label: says what was paid AND what has gone back. */
  paymentLabel: string;
  paymentDetail: string;
  tone: OutcomeTone;
  /** What the customer has actually paid the shop after refunds (never below zero). */
  netInr: number;
  /** Money paid back so far. */
  refundedInr: number;
  /** Refunds recorded but not yet paid. */
  refundDueInr: number;
  /** The whole order value has gone back (refund or exchange credit). */
  fullyReturned: boolean;
};

// Colour tells the story at a glance: grey = money went back, violet = swapped, amber = still open, red = refund owed.
export const OUTCOME_CLASS: Record<OutcomeTone, string> = {
  refunded: TONE.neutral,
  exchanged: TONE.info,
  partial: TONE.neutral,
  due: TONE.danger,
  progress: TONE.warn,
};

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/**
 * Combines the order (handed over, paid) with its return cases into ONE status and ONE payment line.
 * Returns null when nothing money-related happened, so the normal order labels are used untouched.
 * A return never changes the fact that the order was handed over and paid; it changes how the order is described:
 *   fully refunded  ->  "Returned · refunded"  /  "Refunded ₹X"      (paid ₹X, now ₹0)
 *   part refunded   ->  "Delivered · part returned" / "Paid · ₹Y refunded"  (net ₹Z)
 *   refund recorded ->  "Return in progress" / "Paid · refund due ₹Y"
 */
export function returnOutcomeOf(
  order: Pick<Order, "status" | "payment_status" | "total_inr"> & Partial<Pick<Order, "delivery_type">>,
  s: OrderReturnSummary | undefined,
): ReturnOutcome | null {
  if (!s || s.cases === 0 || order.status !== "completed" || order.payment_status !== "paid") return null;
  const total = Number(order.total_inr) || 0;
  const refunded = s.refundedInr;
  const credit = s.exchangeCreditInr ?? 0; // older cached data has no such field
  const due = s.refundPendingInr;
  if (refunded <= 0 && credit <= 0 && due <= 0) return null;

  const returned = Math.min(total, refunded + credit);
  const net = Math.max(0, Math.round((total - returned) * 100) / 100);
  const fully = total > 0 && returned >= total - 0.5;
  const base = { netInr: net, refundedInr: refunded, refundDueInr: due, fullyReturned: fully };

  if (fully && refunded > 0 && credit <= 0) {
    return { ...base, tone: "refunded", statusLabel: "Returned · refunded", paymentLabel: `Refunded ${inr(refunded)}`, paymentDetail: `Was paid ${inr(total)} · now ${inr(0)}` };
  }
  if (fully) {
    return { ...base, tone: "exchanged", statusLabel: "Returned · exchanged", paymentLabel: `Exchanged ${inr(credit)}`, paymentDetail: `Credit used on a new order` };
  }
  if (returned > 0) {
    const more = due > 0 ? ` · ${inr(due)} refund due` : "";
    const what = refunded > 0 && credit <= 0 ? `${inr(refunded)} refunded` : refunded <= 0 ? `${inr(credit)} exchanged` : `${inr(returned)} returned`;
    return { ...base, tone: "partial", statusLabel: `${order.delivery_type === "pickup" ? "Collected" : "Delivered"} · part returned`, paymentLabel: `Paid · ${what}`, paymentDetail: `Now ${inr(net)}${more}` };
  }
  // Only a pending refund so far: nothing has gone back yet.
  return { ...base, tone: "due", statusLabel: "Return in progress", paymentLabel: `Paid · ${inr(due)} refund due`, paymentDetail: "Return recorded, not refunded yet" };
}

/** The same outcome as a plain sentence for the order window. */
export function outcomeSentence(o: ReturnOutcome, total: number): string {
  if (o.fullyReturned) return `Paid ${inr(total)}, then returned. Nothing kept: net ${inr(0)}.`;
  if (o.refundedInr > 0 || o.netInr < total) return `Paid ${inr(total)} · ${inr(total - o.netInr)} given back · net ${inr(o.netInr)}.`;
  return `Paid ${inr(total)} · refund of ${inr(o.refundDueInr)} not paid yet.`;
}

/* ------------- a return's own progress, labelled as the return (not the order) ------------- */

export type ReturnStep = { label: string; done: boolean; at?: string | null; who?: string | null };

/** A return whose old item the rider has collected but the store has not yet confirmed back. The step that was easy to lose. */
export const awaitingStoreReceipt = (
  c: Pick<ReturnCase, "pickup_required" | "status" | "pickup_status" | "received_at_store_at">,
) => !!c.pickup_required && c.status !== "cancelled" && c.pickup_status === "picked_up" && !c.received_at_store_at;

/** The stages a return goes through, in order, so it can never be mistaken for the order's own progress. */
export function returnStepsOf(c: ReturnCase): ReturnStep[] {
  const steps: ReturnStep[] = [{ label: "Return recorded", done: true, at: c.created_at, who: c.created_by_name }];
  if (c.pickup_required) {
    steps.push({ label: "Item collected", done: c.pickup_status === "picked_up", at: c.pickup_at, who: c.pickup_by_name });
    steps.push({ label: "Back at the store", done: !!c.received_at_store_at, at: c.received_at_store_at, who: c.received_by_name });
  }
  const done = c.status === "completed";
  const refund = c.order_refunds?.[0];
  if (c.resolution === "replacement") steps.push({ label: "New order delivered", done, at: c.completed_at });
  else if (c.resolution === "exchange") steps.push({ label: "Exchange settled", done, at: c.completed_at, who: c.exchange_settled_by_name });
  else steps.push({ label: "Refund paid", done, at: refund?.paid_at ?? c.completed_at, who: refund?.paid_by_name });
  return steps;
}


/**
 * The one line that says what happened to an order that was already delivered / collected, for the Orders table and
 * the order window. Money first (returned / part returned / refund due), then swaps with no money (replacement,
 * exchange), then a pickup still to do. Null = nothing happened after delivery, so the normal status shows.
 * `fromMoney` = the line already says the money part, so the small badges under it are not needed.
 */
export function afterSaleStatusOf(
  order: Pick<Order, "status" | "payment_status" | "total_inr"> & Partial<Pick<Order, "delivery_type">>,
  s: OrderReturnSummary | undefined,
): { label: string; className: string; fromMoney: boolean } | null {
  if (!s || s.cases === 0 || order.status !== "completed") return null;
  const o = returnOutcomeOf(order, s);
  if (o) return { label: o.statusLabel, className: OUTCOME_CLASS[o.tone], fromMoney: true };
  const word = order.delivery_type === "pickup" ? "Collected" : "Delivered";
  if (s.awaitingStore) return { label: `${word} · item to receive at store`, className: TONE.warn, fromMoney: false };
  if (s.replacementPending) return { label: `${word} · replacement pending`, className: TONE.warn, fromMoney: false };
  if (s.exchangePending) return { label: `${word} · exchange pending`, className: TONE.warn, fromMoney: false };
  if (s.pickupPending) return { label: `${word} · return pickup pending`, className: TONE.warn, fromMoney: false };
  if (s.replacementDone) return { label: `${word} · replaced`, className: TONE.info, fromMoney: false };
  if (s.exchangeDone) return { label: `${word} · exchanged`, className: TONE.info, fromMoney: false };
  return null;
}
