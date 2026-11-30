/**
 * Returns, refunds and credit notes (database migration 017).
 *
 * A "return case" is raised on a paid, handed-over order: why, which items, how much. The refund is then paid
 * (now, or later) and a numbered credit note is issued. The original invoice is never erased.
 * All writes go through database functions that check the rules; the app only calls them and reads the results.
 */
import { supabase } from "./supabase";
import type { Order } from "./types";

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
  const { data, error } = await supabase.rpc("create_return_case", params);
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
export async function fetchReplacementCostSince(sinceIso: string | null): Promise<{ count: number; total: number }> {
  let q = supabase.from("order_returns").select("cost_inr, created_at").eq("resolution", "replacement").neq("status", "cancelled");
  if (sinceIso) q = q.gte("created_at", sinceIso);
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
      ? { label: "Refund to be paid at the door", tone: "warn" }
      : { label: "Refund pending at the store", tone: "warn" };
  }
  const how = f.method ? ` · ${METHOD_LABEL[f.method]}` : "";
  return f.paid_from && f.paid_from !== "business"
    ? { label: `Refunded at the door${how}`, tone: "good" }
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
