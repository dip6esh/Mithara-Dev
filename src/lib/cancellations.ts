import { supabase } from "./supabase";
import type { Order } from "./types";

export type CancelReason =
  | "customer_changed_mind"
  | "kitchen_cannot_make"
  | "out_of_stock"
  | "payment_problem"
  | "duplicate_order"
  | "other";

/** Plain-language reasons, in the order they are shown. */
export const CANCEL_REASONS: { value: CancelReason; label: string }[] = [
  { value: "customer_changed_mind", label: "Customer changed their mind" },
  { value: "kitchen_cannot_make", label: "Kitchen can't make it" },
  { value: "out_of_stock", label: "Item out of stock" },
  { value: "payment_problem", label: "Payment problem" },
  { value: "duplicate_order", label: "Duplicate order" },
  { value: "other", label: "Other" },
];
export const CANCEL_REASON_LABEL: Record<CancelReason, string> = Object.fromEntries(
  CANCEL_REASONS.map((r) => [r.value, r.label]),
) as Record<CancelReason, string>;

export type RefundMethod = "cash" | "upi" | "bank_transfer" | "card";
export const REFUND_METHODS: { value: RefundMethod; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "card", label: "Card" },
];
export const REFUND_METHOD_LABEL: Record<RefundMethod, string> = Object.fromEntries(
  REFUND_METHODS.map((m) => [m.value, m.label]),
) as Record<RefundMethod, string>;

export type RefundStatus = "none" | "pending" | "paid" | "void";

export type Cancellation = {
  order_id: string;
  order_number: string;
  customer_name: string;
  reason: CancelReason;
  note: string | null;
  food_made: boolean;
  cancelled_by_name: string | null;
  cancelled_at: string;
  amount_paid_inr: number;
  refund_status: RefundStatus;
  refund_method: RefundMethod | null;
  refund_reference: string | null;
  refund_notes: string | null;
  refund_paid_at: string | null;
  refund_paid_by_name: string | null;
  /** Database update 039: the order had already been delivered / collected when it was cancelled. */
  was_delivered?: boolean;
};

const COLUMNS =
  "order_id, order_number, customer_name, reason, note, food_made, cancelled_by_name, cancelled_at, amount_paid_inr, refund_status, refund_method, refund_reference, refund_notes, refund_paid_at, refund_paid_by_name";

/**
 * The most recent cancellations, keyed by order id. One small query (the table only holds cancelled orders),
 * read alongside the orders so the table can show "Refund due" and the popup can show what happened.
 */
export async function fetchCancellationMap(): Promise<Record<string, Cancellation>> {
  const read = (cols: string) =>
    supabase.from("order_cancellations").select(cols).order("cancelled_at", { ascending: false }).limit(300);
  // Ask for the newest column first; if update 039 has not been run yet, fall back to the older list.
  let { data, error } = await read(`${COLUMNS}, was_delivered`);
  if (error) ({ data, error } = await read(COLUMNS));
  if (error) throw error;
  const map: Record<string, Cancellation> = {};
  for (const r of (data ?? []) as unknown as Cancellation[]) map[r.order_id] = r;
  return map;
}

export type CancelInput = {
  orderId: string;
  reason: CancelReason;
  note?: string;
  foodMade?: boolean;
  refundNow?: boolean;
  method?: RefundMethod;
  reference?: string;
};

export async function cancelOrder(i: CancelInput) {
  const { error } = await supabase.rpc("cancel_order", {
    p_order_id: i.orderId,
    p_reason: i.reason,
    p_note: i.note ?? null,
    p_food_made: i.foodMade ?? false,
    p_refund_now: i.refundNow ?? false,
    p_method: i.refundNow ? (i.method ?? null) : null,
    p_reference: i.refundNow ? (i.reference ?? null) : null,
  });
  if (error) throw error;
}

export async function payCancellationRefund(orderId: string, method: RefundMethod, reference?: string, notes?: string) {
  const { error } = await supabase.rpc("pay_cancellation_refund", {
    p_order_id: orderId,
    p_method: method,
    p_reference: reference ?? null,
    p_notes: notes ?? null,
  });
  if (error) throw error;
}

/** What to show in a Payment chip for a CANCELLED order that was paid (otherwise null: use the normal chip). */
export function cancelledPaymentChip(
  order: Pick<Order, "status" | "payment_status">,
  c: Cancellation | undefined,
): { label: string; tone: "danger" | "neutral" } | null {
  if (order.status !== "cancelled" || order.payment_status !== "paid") return null;
  if (c?.refund_status === "paid") return { label: "Refunded", tone: "neutral" };
  if (c?.refund_status === "pending") return { label: "Refund due", tone: "danger" };
  return { label: "Refund not recorded", tone: "neutral" };
}

/** Database errors are written for staff, so pass them on as they are. */
export function cancelErrorMessage(e: unknown, fallback: string): string {
  const m = (e as { message?: string } | null)?.message;
  if (m && /migration|function .*does not exist|schema cache|could not find/i.test(m)) {
    return "Cancellation is not set up yet. Run migration 033_order_cancellation.sql in Supabase.";
  }
  return m || fallback;
}
