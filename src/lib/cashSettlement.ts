/**
 * Cash collected at the door (cash on delivery) and settling it with the delivery person.
 * Needs database update 035_cod_cash_settlement.sql. Until it is installed every reader here quietly returns
 * "nothing", so the rest of the admin keeps working.
 *
 * Where a door payment can end up:
 *   cash          the rider holds it and owes it to the shop
 *   shop_upi      paid straight into the shop's account (shop QR): nothing owed
 *   personal_upi  paid into the rider's own UPI: the rider owes it to the shop
 */
import { supabase } from "./supabase";

export type CollectedInto = "cash" | "shop_upi" | "personal_upi";

export const COLLECTED_INTO_LABEL: Record<CollectedInto, string> = {
  cash: "Cash",
  shop_upi: "Shop UPI",
  personal_upi: "Rider’s own UPI",
};

/** The rider's own open balance: money they are carrying, minus door refunds, = what to hand in. */
export type MyCashBalance = {
  cash: number;
  personal_upi: number;
  shop_upi: number;
  orders: number;
  refund_cash_deduct: number;
  refund_owed: number;
  /** Positive: hand this much to the shop. Negative: the shop owes the rider. */
  net_to_hand_in: number;
};

export const EMPTY_CASH_BALANCE: MyCashBalance = {
  cash: 0,
  personal_upi: 0,
  shop_upi: 0,
  orders: 0,
  refund_cash_deduct: 0,
  refund_owed: 0,
  net_to_hand_in: 0,
};

/** One rider's open balance, as the shop sees it. */
export type RiderAccount = MyCashBalance & {
  user_id: string;
  name: string | null;
  refunds: number;
  since: string | null;
};

export type CashSettlementRow = {
  id: string;
  delivery_user_id: string;
  delivery_name: string | null;
  orders_count: number;
  cash_collected: number;
  personal_upi_collected: number;
  shop_upi_collected: number;
  refund_cash_deducted: number;
  refund_owed_to_rider: number;
  expected_amount: number;
  received_amount: number;
  difference_amount: number;
  note: string | null;
  settled_by_name: string | null;
  settled_at: string;
};

export type OpenCollection = {
  order_id: string;
  order_number: string;
  amount_inr: number;
  paid_via: "cash" | "upi";
  collected_into: CollectedInto;
  collected_at: string;
};

const n = (v: unknown) => Number(v) || 0;

function toBalance(d: Partial<MyCashBalance> | null | undefined): MyCashBalance {
  if (!d) return EMPTY_CASH_BALANCE;
  return {
    cash: n(d.cash),
    personal_upi: n(d.personal_upi),
    shop_upi: n(d.shop_upi),
    orders: n(d.orders),
    refund_cash_deduct: n(d.refund_cash_deduct),
    refund_owed: n(d.refund_owed),
    net_to_hand_in: n(d.net_to_hand_in),
  };
}

export function friendlyCashError(err: unknown): string {
  const e = err as { message?: string; code?: string } | null;
  const msg = e?.message ?? "";
  if (e?.code === "PGRST202" || e?.code === "42883" || e?.code === "42P01" || e?.code === "PGRST205" || /Could not find the function/i.test(msg)) {
    return "Cash settle-up is not set up yet. Run the database update 035_cod_cash_settlement.sql in Supabase.";
  }
  return msg || "Something went wrong. Please try again.";
}

/** The signed-in rider's balance. `null` = update 035 is not installed (or this login has no access). */
export async function fetchMyCashBalance(): Promise<MyCashBalance | null> {
  const { data, error } = await supabase.rpc("my_cod_balance");
  if (error) return null;
  return toBalance(data as Partial<MyCashBalance>);
}

/** Every rider's open balance (Owner, Manager, Counter). `null` = update 035 is not installed. */
export async function fetchRiderAccounts(): Promise<RiderAccount[] | null> {
  const { data, error } = await supabase.rpc("cod_balances");
  if (error) return null;
  return ((data as Array<Partial<RiderAccount>>) ?? []).map((d) => ({
    ...toBalance(d),
    user_id: String(d.user_id),
    name: d.name ?? null,
    refunds: n(d.refunds),
    since: d.since ?? null,
  }));
}

/** Riders who are holding cash / UPI (or are owed refunds) that has not been settled with the shop. One rule for the sidebar and the page pills. */
export const ridersHoldingMoney = (accounts: RiderAccount[]) =>
  accounts.filter((a) => a.cash + a.personal_upi + a.refund_cash_deduct + a.refund_owed > 0 || a.net_to_hand_in !== 0);

/** The open (not yet settled) door payments of one rider, newest first. */
export async function fetchOpenCollections(userId?: string): Promise<OpenCollection[]> {
  let q = supabase
    .from("cod_collections")
    .select("order_id, order_number, amount_inr, paid_via, collected_into, collected_at")
    .is("settled_at", null)
    .order("collected_at", { ascending: false })
    .limit(500);
  if (userId) q = q.eq("delivery_user_id", userId);
  const { data, error } = await q;
  if (error || !data) return [];
  return (data as OpenCollection[]).map((r) => ({ ...r, amount_inr: n(r.amount_inr) }));
}

const SETTLEMENT_COLS =
  "id, delivery_user_id, delivery_name, orders_count, cash_collected, personal_upi_collected, shop_upi_collected, " +
  "refund_cash_deducted, refund_owed_to_rider, expected_amount, received_amount, difference_amount, note, settled_by_name, settled_at";

/** Past settlements, newest first (the rider sees their own; staff see everyone's). */
export type RefundSettlementRow = {
  id: string;
  delivery_name: string | null;
  owed_to_delivery: number;
  cash_to_deduct: number;
  refunds_count: number;
  note: string | null;
  settled_by_name: string | null;
  settled_at: string;
};

/** The latest refund settle-ups with riders (shown under Payments → Rider cash). */
export async function fetchRefundSettlements(limit = 10): Promise<RefundSettlementRow[]> {
  const { data } = await supabase
    .from("refund_settlements")
    .select("id, delivery_name, owed_to_delivery, cash_to_deduct, refunds_count, note, settled_by_name, settled_at")
    .order("settled_at", { ascending: false })
    .limit(limit);
  return (data as RefundSettlementRow[]) ?? [];
}

export async function fetchCashSettlements(limit = 10, userId?: string): Promise<CashSettlementRow[]> {
  let q = supabase.from("cod_settlements").select(SETTLEMENT_COLS).order("settled_at", { ascending: false }).limit(limit);
  if (userId) q = q.eq("delivery_user_id", userId);
  const { data, error } = await q;
  if (error || !data) return [];
  return (data as unknown as CashSettlementRow[]).map((r) => ({
    ...r,
    cash_collected: n(r.cash_collected),
    personal_upi_collected: n(r.personal_upi_collected),
    shop_upi_collected: n(r.shop_upi_collected),
    refund_cash_deducted: n(r.refund_cash_deducted),
    refund_owed_to_rider: n(r.refund_owed_to_rider),
    expected_amount: n(r.expected_amount),
    received_amount: n(r.received_amount),
    difference_amount: n(r.difference_amount),
  }));
}

/** The rider says where a UPI door payment went (shop QR, or their own UPI). Only until it is settled. */
export async function setUpiDestination(orderId: string, into: "shop_upi" | "personal_upi"): Promise<void> {
  const { error } = await supabase.rpc("set_cod_upi_destination", { p_order_id: orderId, p_into: into });
  if (error) throw new Error(friendlyCashError(error));
}

/**
 * Square up with one rider. `received` is the money that actually changed hands: positive = the rider handed it
 * to the shop, negative = the shop paid the rider. A note is required when it differs from what was expected.
 */
export async function settleRiderAccount(userId: string, received: number, note?: string) {
  const { data, error } = await supabase.rpc("settle_delivery_account", {
    p_user_id: userId,
    p_received: received,
    p_note: note?.trim() || null,
  });
  if (error) throw new Error(friendlyCashError(error));
  return data as { settlement_id: string; orders: number; expected: number; received: number; difference: number };
}


/**
 * Per order: cash (or UPI to the rider's own number) that a rider took at the door and has not yet settled with the
 * shop. UPI paid to the shop's own QR is not here, because that money is already the shop's. Empty if cash settle-up
 * is not set up or this person may not see it, so the Orders table simply shows nothing extra.
 */
export async function fetchRiderHeldMap(): Promise<Record<string, { amount: number; rider: string | null; userId?: string }>> {
  const { data, error } = await supabase
    .from("cod_collections")
    .select("order_id, amount_inr, delivery_name, delivery_user_id")
    .is("settled_at", null)
    .in("collected_into", ["cash", "personal_upi"])
    .limit(2000);
  if (error || !data) return {};
  const out: Record<string, { amount: number; rider: string | null; userId?: string }> = {};
  for (const r of data as Array<{ order_id: string; amount_inr: number | string; delivery_name: string | null; delivery_user_id: string | null }>) {
    out[r.order_id] = { amount: Number(r.amount_inr) || 0, rider: r.delivery_name, userId: r.delivery_user_id ?? undefined };
  }
  return out;
}
