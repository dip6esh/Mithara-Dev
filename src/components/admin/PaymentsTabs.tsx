import { useEffect, useState } from "react";
import { TabPills } from "./TabPills";
import { CASH_ACCOUNTS_CACHE_KEY, cacheGet, cacheSet } from "../../lib/adminCache";
import { fetchRiderAccounts, ridersHoldingMoney, type RiderAccount } from "../../lib/cashSettlement";

/**
 * The pill row at the top of every Payments page: Rider cash (the Settle-up page) and Invoices.
 * The number on Rider cash is how many riders still hold money that is not settled with the shop.
 * A page that already has the rider accounts passes `riders` so the number is live; the others look it up.
 */
export function PaymentsTabs({ active, riders }: { active: "rider-cash" | "invoices"; riders?: number }) {
  // Starts from the last known number, so the pill doesn't pop in late on the Invoices page.
  const [own, setOwn] = useState<number | undefined>(() => {
    const cached = cacheGet<RiderAccount[] | null>(CASH_ACCOUNTS_CACHE_KEY);
    return cached ? ridersHoldingMoney(cached).length : undefined;
  });
  useEffect(() => {
    if (riders !== undefined) return;
    let alive = true;
    void fetchRiderAccounts()
      .then((a) => {
        if (!a) return;
        cacheSet(CASH_ACCOUNTS_CACHE_KEY, a);
        if (alive) setOwn(ridersHoldingMoney(a).length);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [riders]);
  const count = riders ?? own;
  return (
    <TabPills
      to="/admin/settle-up"
      label="Payments"
      active={active}
      tabs={[
        { value: "rider-cash", label: "Rider cash", to: "/admin/settle-up", count },
        { value: "invoices", label: "Invoices", to: "/admin/invoices" },
      ]}
    />
  );
}
