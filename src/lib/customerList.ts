import { supabase } from "./supabase";
import type { CustomerAddress, Order } from "./types";

/** One row of Admin → Customers. */
export type CustomerRow = {
  key: string;
  id: string | null;
  name: string;
  phone: string;
  email: string | null;
  orderCount: number;
  totalSpent: number;
  lastOrderDate: string;
  orders: Order[];
  addresses: CustomerAddress[];
  /** How this customer's orders came in: website, phone, walk-in. */
  sources: Record<string, number>;
  /** The order history is loaded when a customer is opened (database update 037), not for the whole list. */
  ordersLoaded?: boolean;
};

/** Only the few fields the list needs. No items, no addresses: this page used to download every order in full. */
const LEAN_ORDER_COLS = "id, order_number, created_at, status, total_inr, delivery_type, source, customer_id, customer_name, customer_phone, customer_email";

type SummaryRow = {
  key: string;
  id: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  order_count: number;
  total_spent: number;
  last_order_at: string;
  sources: Record<string, number>;
};

/** The same person whatever the formatting ("98765 43210", "+91 9876543210"): compare the last 10 digits. */
const phoneKey = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "").slice(-10);


/**
 * The customer list for Admin → Customers: one row per customer, newest activity first. Used by the page and by the
 * sign-in warm-up so the page opens instantly. Throws if the database can't be read.
 */
export async function fetchCustomerList(): Promise<CustomerRow[]> {
  // Preferred: the database groups orders into one row per customer (update 037). Saved addresses come alongside.
  const [summaryRes, addressesRes] = await Promise.all([
    supabase.rpc("admin_customer_summaries"),
    supabase.from("customer_addresses").select("*"),
  ]);

  let rows: CustomerRow[];
  if (!summaryRes.error && Array.isArray(summaryRes.data)) {
    rows = (summaryRes.data as SummaryRow[]).map((r) => ({
      key: r.key,
      id: r.id,
      name: r.name || "Guest Customer",
      phone: r.phone || "",
      email: r.email,
      orderCount: Number(r.order_count) || 0,
      totalSpent: Number(r.total_spent) || 0,
      lastOrderDate: r.last_order_at,
      orders: [],
      addresses: [],
      sources: Object.fromEntries(Object.entries(r.sources ?? {}).filter(([, n]) => Number(n) > 0)) as Record<string, number>,
      ordersLoaded: false,
    }));
  } else {
    // Update 037 is not installed yet: group the orders here, but only download the fields the list uses.
    const { data: orders, error: ordersErr } = await supabase.from("orders").select(LEAN_ORDER_COLS).order("created_at", { ascending: false });
    if (ordersErr) throw ordersErr;
    const map = new Map<string, CustomerRow>();
    (orders || []).forEach((order) => {
      const o = order as unknown as Order;
      const key = phoneKey(o.customer_phone) || o.customer_id || o.id;
      if (!map.has(key)) {
        map.set(key, {
          key,
          id: o.customer_id,
          name: o.customer_name || "Guest Customer",
          phone: o.customer_phone || "",
          email: o.customer_email || null,
          orderCount: 0,
          totalSpent: 0,
          lastOrderDate: o.created_at,
          orders: [],
          addresses: [],
          sources: {},
          ordersLoaded: true,
        });
      }
      const row = map.get(key)!;
      if (!row.id && o.customer_id) row.id = o.customer_id;
      if (!row.email && o.customer_email) row.email = o.customer_email;
      const src = o.source ?? "website";
      row.sources[src] = (row.sources[src] ?? 0) + 1;
      row.orderCount += 1;
      if (o.status === "new" || o.status === "completed") row.totalSpent += o.total_inr || 0;
      row.orders.push(o);
    });
    rows = Array.from(map.values());
  }

  // Attach saved addresses to registered customers (index by id once, instead of scanning for every address).
  const addresses = addressesRes.data;
  if (addresses) {
    const byCustomerId = new Map<string, CustomerRow[]>();
    for (const row of rows) {
      if (!row.id) continue;
      const list = byCustomerId.get(row.id);
      if (list) list.push(row);
      else byCustomerId.set(row.id, [row]);
    }
    (addresses as CustomerAddress[]).forEach((addr) => {
      byCustomerId.get(addr.customer_id)?.forEach((row) => row.addresses.push(addr));
    });
  }

  return rows;
}
