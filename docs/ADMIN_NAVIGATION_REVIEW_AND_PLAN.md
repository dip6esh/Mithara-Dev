# Mithara admin: navigation review and development plan

> Update: the sidebar sub-menus were removed and the order cycle is planned in `ORDER_LIFECYCLE_AND_SIDEBAR_PLAN.md` (Step 1 built, Steps 2 and 3 planned).

Product notes from December 9, 2026, based on project version 92

## Purpose

This document records how Mithara's admin sidebar compares with what a typical restaurant management system offers, what makes the current admin feel complicated, and what is missing. It is meant to be picked up later as a development plan. Mithara is treated here as a sweets and bakery shop with takeaway and delivery, not a sit-down restaurant.

## Already done

- **Version 91:** New order is now a slide-in panel from the right. The menu shows as small photo tiles on the left, and the cart and order details sit on the right with Save always in view.
- **Version 92:** "Handed over" and "at the door" wording was replaced across the app with Delivered, Collected, Completed and Cash on delivery, depending on the order type.
- **Version 94 (Phase 1, first part):**
  - **Settle-up** moved out of Returns into its own page under Deliveries (`src/routes/admin/settle-up.tsx`). It is open to Owner, Manager and Counter, not to delivery staff. The Counter, who cannot open Deliveries, sees it as its own sidebar item. The old `?tab=settle` link on Returns no longer exists.
  - **Revenue renamed to Reports** in the sidebar and page title. The address `/admin/revenue` is unchanged.
  - **Delivery history** needed no change: for Owner and Manager it already sits under Deliveries as "History". The Counter, who cannot open Deliveries, still sees it as a separate item.
- **Version 95 (Phase 1, second part):**
  - **Invoices** now sits under Orders in the sidebar for Owner, Manager and Counter (all three can open both). The Cash / Online switch moved onto the Invoices page itself. The sidebar group that held it is now simply called "Returns".
  - **Pickups** in Deliveries was renamed **Return pickups**. It is not for customers collecting from the shop: it lists returned items riders collect back from customers, so it correctly stays with Deliveries.
- **Not changed:** about 8 error messages that come from the database still use the old wording. Fixing them needs a database migration.

## What the sidebar has today

| Group | Item | Sub-sections |
|---|---|---|
| Overview | Dashboard | none |
| Orders and delivery | Orders | Received, Ready, Completed, Cancelled, Unpaid, All |
| | Kitchen | none |
| | Deliveries | Coming up, Ready, On the road, Pickups, Done |
| | Delivery history | none (nests under Deliveries for staff who can open both) |
| Returns and bills | Returns | Pending, Closed, Cancelled, All, Settle-up |
| | Invoices | Cash, Online |
| Customers and sales | Customers | none |
| | Revenue | none |
| Shop setup | Menu | none (includes daily portion limits) |
| | Staff | none |
| | Settings | none |

That is 12 sidebar items and about 25 sub-sections.

## Typical restaurant system compared with Mithara

| Typical section | What it does | Mithara today |
|---|---|---|
| Dashboard | Today's sales, live orders, alerts | Yes |
| POS / billing | Staff take counter and phone orders and charge | Partly: only the New order button on Orders |
| Orders | Live and past orders | Yes |
| Kitchen display | Cooks see tickets and mark them ready | Yes, plus kitchen ticket printing |
| Delivery | Assign riders, track, settle rider cash | Yes |
| Menu | Items, prices, availability | Yes, with daily portion limits |
| Inventory | Ingredients, purchases, wastage, suppliers | No (only daily portions per item) |
| Customers / CRM | Customer list and history | Yes |
| Offers / coupons | Promo codes, campaigns | No (manual discounts on an order, and a banner) |
| Reports | Sales, items, tax, day-end | Partly: Revenue with CSV export |
| Cash register / expenses | Shift open and close, cash counted, expenses | No (only rider cash settle-up) |
| Staff | Roles, attendance, shifts | Partly: roles only |
| Settings | Tax, hours, payments, invoice details | Yes |
| Returns and invoices | Refunds, bills, credit notes | Yes (more than most systems) |

## What makes it feel complicated

1. **The same order appears in four places:** Orders, Kitchen, Deliveries and the Dashboard. "Ready" is a tab in both Orders and Deliveries.
2. **Settle-up is under Returns, but it is about rider cash.** It belongs with Deliveries.
3. **Delivery history is its own page.** It could be a tab inside Deliveries.
4. **Revenue and the Dashboard overlap**, since both show sales.
5. **Invoices is a separate section.** Most systems keep the bill inside the order. The Cash and Online split is also not how people look for a bill (by order number or date).
6. **Sub-menus are heavy.** Orders has 6, Deliveries 5 and Returns 5.

None of these features are wrong. The problem is where they sit and how often they repeat.

## Plan

### Phase 1: simplify the navigation (no new features)

- **POS inside Orders.** The New order panel stays the main way to take an order. Decide whether to also add a POS item in the sidebar that opens the same screen full-page, with the cart always on the right. Both would use the same code.
- **Move Settle-up** from Returns to Deliveries (rider cash belongs with riders). *Done in version 94.*
- **Fold Delivery history** into Deliveries as a History tab. *Already the case for Owner and Manager; checked in version 94.*
- **Rename Revenue to Reports**, so later reports (below) have a home. *Done in version 94.*
- **Bring Invoices into Orders.** *Done in version 95.* Each order already links to its invoice ("View invoice"). The Cash / Online split on the Invoices page was kept on purpose: "Online" currently holds demo payments, so mixing the two would put demo invoices into the real totals and into the accountant download. Revisit when a real payment gateway goes live.
- **Pickups.** *Corrected in version 95.* The Pickups tab in Deliveries is for returned items riders collect from customers, not store pickups, so it stays; it was renamed Return pickups. (The earlier plan to move it into Orders was based on a misreading.)

Sidebar after Phase 1 (10 items): Dashboard, Orders, Kitchen, Deliveries, Returns, Customers, Reports, Menu, Staff, Settings.

Where to look in the code: the sidebar is defined in `src/components/admin/AdminLayout.tsx` (`NAV_GROUPS`), the order panel is `src/components/admin/StaffOrderDialog.tsx`, and rider cash is in `src/lib/cashSettlement.ts` and `src/components/admin/CashSettleSection.tsx`.

### Phase 2: day-end report and cash drawer (highest priority missing feature)

Staff take cash and UPI at the counter, but nothing tells the owner "expected X, counted Y" at closing.

- Open a shift with a starting cash float.
- Show cash and UPI sales by payment method for the shift (orders already record how they were paid).
- Record expenses and paid-outs during the day.
- At closing, enter the cash counted and see the difference against what was expected.
- Close the shift and print or export a day-end report.
- Who can use it: Owner, Manager and Counter.

### Phase 3: offers and coupon codes

Customers cannot use a code today, and staff discount by hand each time.

- Code, percent or rupee amount, minimum order, valid dates, total usage limit, per-customer limit.
- Works for delivery, pickup or both.
- Entered at checkout on the website and in the New order panel.
- A usage report (how many times used, total discount given).

### Phase 4: reports

Not found in version 92: a GST / tax summary and a best-selling items report.

- GST summary from invoices, for filing.
- Item-wise and category-wise sales, best sellers.
- Sales by hour and by day, delivery versus pickup, payment mode.
- Export to CSV.

### Phase 5: ingredient stock and expenses

A bakery runs on nuts, butter and kataifi. Today you can limit portions per item, but you cannot track raw materials.

- Start simple: an ingredient list with units, a purchase log, and low-stock alerts.
- Later: link menu items to ingredients so stock goes down as orders are made, plus wastage tracking.
- Expenses recorded here also feed the day-end report.

### Nice to have, later

- Customer feedback and loyalty points.
- Staff attendance and shifts.
- Tables and dine-in (only if you have seating).
- Online ordering marketplaces such as Zomato or Swiggy (only if you plan to list there).

## Open decisions

1. Should POS also be a separate sidebar item, or only the New order button on Orders?
2. Should the Orders tab stay "Completed" for both deliveries and pickups, or be split?
3. Do you have, or plan, dine-in seating? (This decides whether tables are worth building.)
4. Should customers be able to enter coupon codes on the website, or only staff in the New order panel?
5. Do you take advance or bulk orders for events? If yes, a scheduling view is worth adding to the plan.

## Suggested order of work

1. Phase 1 (navigation cleanup), because it makes everything after it easier to find.
2. Phase 2 (day-end report and cash drawer), because it protects the money.
3. Phase 3 (offers), then Phase 4 (reports), then Phase 5 (ingredient stock).
