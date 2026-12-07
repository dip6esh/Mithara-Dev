/**
 * Shared wording + helpers for the simple order flow.
 *   Order received  ->  Handed over   (or Cancelled)
 * Payment is either "paid online" already, or "collect at handover" (cash / UPI).
 */
import { formatINR } from "./enquiry";
import type { Order, OrderStatus, PaidVia } from "./types";
import { TONE } from "./adminTones";

export const STATUS_LABEL: Record<OrderStatus, string> = {
  pending_payment: "Awaiting payment",
  new: "Order received",
  completed: "Handed over",
  cancelled: "Cancelled",
};

export const PAID_VIA_LABEL: Record<PaidVia, string> = {
  cash: "Cash",
  upi: "UPI",
  card: "Card",
};

export type PaymentTone = "paid" | "due" | "waiting";

/** One clear answer to "has this been paid, and if not, what do we collect?" */
export function paymentSummary(o: Order): { label: string; detail: string; tone: PaymentTone } {
  if (o.status === "pending_payment") {
    return { label: "Awaiting payment", detail: "Customer is paying online", tone: "waiting" };
  }
  if (o.payment_status === "paid") {
    if (o.payment_method !== "cash") {
      return {
        label: "Paid online",
        detail: o.paid_via ? PAID_VIA_LABEL[o.paid_via] : "Online",
        tone: "paid",
      };
    }
    // Paid in person: possibly before the order was ready, so the label says how, not when.
    return {
      label: o.paid_via ? `Paid · ${PAID_VIA_LABEL[o.paid_via]}` : o.delivery_type === "pickup" ? "Paid at pickup" : "Paid on delivery",
      detail: "In person",
      tone: "paid",
    };
  }
  return { label: `Collect ${formatINR(o.total_inr)}`, detail: o.delivery_type === "pickup" ? "Pay at pickup" : "Pay at the door", tone: "due" };
}

export const PAYMENT_TONE_CLASS: Record<PaymentTone, string> = {
  paid: TONE.success,
  due: TONE.neutral,
  waiting: TONE.muted,
};

/** Orders that count towards sales: received or handed over (never abandoned or cancelled ones). */
// A free replacement order is not a sale: it never counts toward revenue or order counts.
export const countsAsSale = (o: Pick<Order, "status"> & { is_replacement?: boolean }) =>
  (o.status === "new" || o.status === "completed") && !o.is_replacement;

/** Where an order came from, in plain words (database update 036). Old rows without it count as website orders. */
export const SOURCE_LABEL: Record<"website" | "phone" | "walk_in", string> = {
  website: "Website",
  phone: "Phone",
  walk_in: "Walk-in",
};
