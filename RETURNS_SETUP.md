# Returns, refunds, replacements & credit notes

Owner, Manager and Counter can record a refund or a replacement on any order that is **paid and handed over**.
Step 1 = refunds + credit notes (database update 017). Step 2 = replacements, pickups, refunds at the door and settling
up with delivery staff (database update 018).

## One-time setup
1. Supabase → *SQL Editor* → *New query* → paste all of `supabase/migrations/017_returns_and_refunds.sql` → **Run**.
   It needs the staff-roles update (014) to be installed first. It only adds things; rollback file:
   `supabase/rollbacks/017_rollback_returns_and_refunds.sql`.
2. Push the code as usual. The website updates on its own. The desktop app needs no update for this
   (a later desktop release also lets credit notes open inside the app window; until then they still open fine via the
   in-page links).

## How it works
- Open an order that has been handed over → **Refund / return**.
- Tap + for each item being refunded, pick a reason (wrong item, damaged, quality, stale, foul smell /
  contaminated, missing item), add a note if you like. The amount is worked out for you (item value, plus tax when
  tax was added on top) and can be changed.
- **Pay it now** (cash / UPI / bank transfer / card, with the UPI or bank reference number) or **Pay it later**.
  Pay-later refunds wait in **Returns → Refund pending**; open one and tap **Mark refund paid** when the money is sent.
- When a refund is paid, a numbered **credit note** (CN/26-27/0001) is issued automatically. The original invoice is
  never changed or cancelled. Credit notes can be opened, printed or saved as PDF from the order or from Returns.
- Dashboard and Revenue subtract refunds on the day they were paid.
- Returned food is **not** put back in stock.

## Rules the database enforces
- Only paid, handed-over orders. Items can't be refunded more times than they were ordered. The total refunded can't
  exceed the order total. A paid refund can't be edited or deleted; an unpaid one can be cancelled.
- Only Owner, Manager and Counter can do any of this. Every case records who did it and when.

## Test it (5 minutes)
1. Hand over a paid test order with 2+ items. Open it → Refund / return → pick one item, a reason → **Pay it now** →
   Cash → refund. You should see the case on the order, a credit note number, and the case under Returns → Refunded.
2. Open the credit note: it should show the invoice it is against, the item, the tax split (if tax applies) and print cleanly.
3. Record a second refund for the same item beyond what was ordered → it must be refused.
4. Record one with **Pay it later** → Returns → Refund pending → Mark refund paid with a UPI reference.
5. Check Revenue / Dashboard: today's sales drop by the refunded amount ("after ₹X refunded").
6. Sign in as a Kitchen or Delivery person: no Returns page, no refund button.

## Cleaning test data
`supabase/reset_orders_fresh_start.sql` now also clears returns, refunds and credit notes (and restarts their numbering).

## Tax note
Credit notes split tax in proportion to the original invoice. Please have your accountant confirm this matches how
they want credit notes filed. Free replacements (step 2) will not create a new invoice.


---

# Step 2: replacements, pickups, refunds at the door, settle-up

## One-time setup
Supabase → SQL Editor → run `supabase/migrations/018_returns_step2.sql` (after 014 and 017). Rollback:
`supabase/rollbacks/018_rollback_returns_step2.sql`. Push the code as usual. **Desktop users get all of this without
updating the app.** (Credit notes opening inside the app window needs the next desktop release, already prepared in
`desktop/main.js`.)

## What's new
- **Replacement instead of refund.** In *Refund / replace* choose **Replacement**. A free order tagged **REPLACEMENT** goes
  to the kitchen (it shows the blue tag on the kitchen board and on Deliveries). The items default to the ones that came
  back; you can change the names/quantities to send a different item. It is **not a sale**: no invoice, and it is left out
  of revenue and order counts. If the replacement is for a walk-in, the Counter hands it over from Orders as usual.
- **Pickup of the old item** (delivery orders). Choose *Yes, send a pickup*. Delivery staff see it under **Items to collect
  from customers** (address, phone, what to take back). Returned food is never put back in stock.
- **Replacement + pickup together.** On the replacement's delivery card, a ticked box "Collect the old item" is recorded
  when they tap *Replacement delivered*. If it wasn't collected, it stays on their pickup list.
- **Refund at the door.** Choose *Refund → At the door*. When the delivery person collects the item they tap
  **Collected · record refund** and say how they paid: **from the cash they collected**, **their own cash**, or **their
  personal UPI** (optional reference) — or "I did not refund at the door" and the shop sends it online later. A paid refund
  issues the credit note like any other.
- **Settle-up.** *Returns → Delivery settle-up* shows, per delivery person, **what the shop owes them** (own cash / personal
  UPI refunds) and **what to deduct from the cash they hand in** (refunds paid from collected cash). Press **Mark as
  settled** whenever you've squared up (Owner, Manager or Counter). No deadlines. Delivery staff see their own balance on
  the Deliveries page.

## Who can do what
Owner / Manager / Counter: create cases, pay refunds, cancel pending ones, settle up. Cancelling a replacement that is
already with the kitchen needs a Manager or the Owner. Delivery: do pickups and refund at the door (only on cases the shop
set up that way). Kitchen: just sees the REPLACEMENT tag.

## Test it (10 minutes)
1. Hand over a paid 2-item **delivery** order. *Refund / replace → Replacement*, one item, reason, pickup **Yes**. A
   REPLACEMENT order should reach the kitchen and (when ready) the Deliveries page, with the "collect old item" box.
2. Deliver it as a delivery person with the box ticked. The case should become Done and the pickup "collected".
3. Another delivery order: *Refund → At the door*. As a delivery person: Items to collect → **Collected · record refund** →
   *my own cash*. A credit note appears. In Returns → Delivery settle-up that person shows **Shop owes them ₹…**. Mark settled.
4. Refund with *Pay it later*, then *Mark refund paid* with a UPI reference (still works as in step 1).
5. Check Revenue/Dashboard: replacement orders add nothing; refunds subtract.
6. Cancel an unfinished replacement as a Manager; as a Counter it should say a manager must do it.

## Good to know
- **Sold-out items:** a replacement for something sold out today is refused with a clear message. Raise its stock in Menu
  Control, then try again.
- Delivery screens refresh by themselves about every 45 seconds, so a new pickup may take up to that long to appear
  (a new replacement order appears at once).
- If a replacement order is cancelled, its case is cancelled too.
- The cleaning script `supabase/reset_orders_fresh_start.sql` clears all of this as well.
- Tax: free replacements get no invoice. Please confirm that with your accountant.


---

# Step 3: exchanges (a different item) and replacement cost tracking

## One-time setup
Supabase → SQL Editor → run `supabase/migrations/019_exchange_and_replacement_cost.sql` (after 014, 017 and 018).
Rollback: `supabase/rollbacks/019_rollback_exchange.sql`. Push the code as usual. The desktop app needs no update.

## Same item again vs different item
- **Same item again** (the old "Replacement"): free, not a sale, no invoice. Its **cost** (the selling price of what was made
  again) is now recorded and shown on the Revenue page.
- **Different item** (new "Exchange"): the customer takes another item at its **real price**.
  - The returned item gets a **credit note**; the new item gets its **own normal order and invoice** (tax worked out like any order).
  - The **price difference is always settled** when the new item is handed over:
    new item costs **more** → the customer pays the difference; costs **less** → the shop refunds the difference.
  - It's recorded: who settled it, how (cash / UPI / card / bank) and the reference.

## How staff use it
1. Order handed over → **Refund / replace / exchange** → choose the returned item(s) and a reason → **Different item**.
2. Pick the new item(s) from the menu. The screen shows: *New item(s) ₹B − credit ₹A = customer pays / shop refunds ₹D*.
   The credit can be changed (e.g. a partial credit).
3. Optional: **send a pickup** to collect the old item (delivery orders).
4. An **EXCHANGE** order (violet tag) goes to the kitchen and, for deliveries, to the delivery team.
5. When handing it over:
   - **Delivery person**: *Exchange delivered* → shows "Collect ₹D" or "Pay back ₹D", choose how (for a refund: from cash
     collected / own cash / personal UPI — these feed the settle-up), tick "I collected the old item" → confirm.
   - **Counter / Manager / Owner**: open the order → **Complete exchange**, or *Returns → Finish exchange*.
6. Confirming marks the new order handed over, records the money, and **issues the credit note** for the returned item.
   (Cancel before that and nothing is credited; only a Manager can cancel once it is with the kitchen.)

## What the numbers do
- **Revenue:** the new item's order counts as a sale; the credit note is subtracted when the exchange is completed. Net effect =
  the value of what the customer kept.
- **Item sales / top products:** items taken back (refunds and exchanges) are **subtracted** from item sales; the new item counts.
  Free same-item replacements do not change item sales (the customer kept the item).
- **Revenue page → "Returns & complaints":** refunds ₹, free replacements ₹ (at selling price), and the total cost of returns.
- Exchange orders count as normal orders (they appear in order counts); same-item replacements do not.

## Test it
1. Hand over a paid order with a ₹300 item. Exchange it for a ₹500 item: screen says "Customer pays ₹200". Complete it as Counter
   with Cash. Check: credit note ₹300 (open it: it names the new order and invoice), new invoice ₹500, Revenue net ₹500 for this customer.
2. Exchange a ₹500 item for a ₹300 one: "Shop refunds ₹200". Complete it as a delivery person (paid from own cash): the refund shows in
   Returns → Delivery settle-up.
3. Equal-value exchange: no money step.
4. Check Revenue → item sales: the returned item's units dropped by one, the new item went up.
5. Do a "Same item again" and check Revenue → Returns & complaints shows its cost.
6. Cancel an unfinished exchange as a Manager: no credit note appears.

## Good to know
- If a new item is sold out for today, the exchange is refused with a clear message; raise its stock in Menu Control first.
- Prices come from the live menu at the time of the exchange.
- The old invoice is never changed. Please have your accountant confirm the credit-note + new-invoice treatment of exchanges.


---

# Update: returns, refunds and replacements now show up everywhere, live

## One-time setup (optional but recommended)
Supabase → SQL Editor → run `supabase/migrations/026_live_updates_for_returns.sql`. Rollback:
`supabase/rollbacks/026_rollback_live_updates_for_returns.sql`. It changes no data. Without it everything still updates, just
within 30–45 seconds (and instantly when you come back to the window) instead of at once.

## What was wrong
Screens only listened for changes to the **orders** table. A refund, replacement, exchange, pickup or credit note is saved in
its own tables and does not change the order row, so Orders, Dashboard, Revenue, Deliveries and Delivery tracking kept
showing old information until you reloaded. The Orders list also had no return status at all.

## What changed
- **Orders list and order window** now show badges: *Refunded ₹X*, *Refund pending*, *Replacement pending*, *Replaced*,
  *Exchange pending*, *Exchanged*, *Pickup pending*.
- **Orders, Dashboard, Revenue, Deliveries, Delivery tracking, Returns and the order's refund panel** refresh on their own
  when a return, refund, credit note or order changes, when the window comes back into view, and on a timer as a fallback.
- Each screen uses its own live channel, so two screens can no longer clash and silently stop updating.
- Recording a refund inside an order refreshes the Orders list straight away.
