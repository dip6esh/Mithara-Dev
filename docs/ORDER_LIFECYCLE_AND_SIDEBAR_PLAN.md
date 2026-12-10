# Mithara admin: one flat sidebar and one order story

Status: **Step 1 is built (this zip). Step 2 and Step 3 are the plan to follow.**
Companion to `ADMIN_NAVIGATION_REVIEW_AND_PLAN.md` (that file covers the bigger roadmap; this one covers the order cycle).

---

## 1. The problem

1. The sidebar had sub-menus (Orders ▸ Received / Ready / ..., Deliveries ▸ ..., Returns ▸ ...) that repeated the pills already on the page.
2. One order's story was spread over five places: **Orders, Returns, Deliveries ▸ Return pickups, Settle-up, Invoices.** To finish one order, the owner jumped between tabs.
3. The words and colours for "what happened to this order" were not consistent:
   - Three words for finished: *Completed* (Orders), *Closed* (Returns), *Done* (Deliveries).
   - Refunded, Exchanged, Part-returned and In-progress were all the same grey, so "Returned · refunded" looked almost like "Delivered".
   - Orders had two separate progress bars (the order's, and the return's after opening the after-sale panel).

## 2. Principles

- **The order is the one object.** Returns, pickups, refunds, replacements and credit notes are chapters of the order, not separate worlds.
- **The sidebar says where; the page says which list.** Sidebar = one flat list of places. Pills at the top of a page = the lists inside that place.
- **A number always has a name next to it.** The small sidebar badge says "something is waiting"; the pills on the page say what it is made of.
- **One word per idea, one colour per meaning.** See section 4.
- **Facts do not change; after-sale events are added.** A delivered order stays delivered. A return is a second event on it, not a rewrite.

## 3. Sidebar (Step 1, built)

Flat list, no arrows, no sub-menus:

| Group | Items |
|---|---|
| Overview | Dashboard |
| Orders & delivery | **Orders** (amber badge = received, not handed over) · Kitchen · **Deliveries** (green badge = ready to take) · **Returns** (amber badge = open cases) |
| Money | **Payments** (amber badge = riders still holding cash / UPI) |
| Customers & sales | Customers · Reports |
| Shop setup | Menu · Staff · Settings |

Rules:

- **Delivery history** is a button in the Deliveries page header and stays in the sidebar only for people who cannot open Deliveries. Implemented with `livesUnder` in `AdminLayout.tsx`.
- **Payments (Step 1d) is the one place for money.** It opens on Rider cash (the old Settle-up page: each rider's cash collected, UPI paid to the rider's own number, door refunds, the amount to hand over, and the Settle up button) and has a second pill, Invoices (cash and online invoices). Both pages keep their old addresses (`/admin/settle-up`, `/admin/invoices`) and share one pill row, `PaymentsTabs.tsx`. The sidebar item lights up on either page. Its badge is the number of riders with an unsettled balance; the same rule (`ridersHoldingMoney`) feeds the badge and the pill. The Deliveries header keeps a "Rider cash" shortcut.
- **Returns moved up** next to Orders, Kitchen and Deliveries, because a return belongs to an order. The "After the sale" group is gone.
- **Left out of Payments on purpose:** *Pay refund* stays inside the return and order flow (an action on an order); *Unpaid* stays a pill on Orders; *Reports* stays under Customers & sales (looking back, not chasing money).
- Collapsed (icon-only) sidebar shows a coloured dot instead of the number.
- Badge numbers refresh live: orders and returns tables are watched in real time, with the 30-second refresh as a backup.
- The "Group" heading *Returns* was renamed **After the sale**, because it now holds Returns and Invoices.

### The pills on each page (Step 1, built)

One shared component, `src/components/admin/TabPills.tsx`, used by Orders, Returns and Deliveries. The chosen list lives in the address (`?tab=...`) so Back, bookmarks and the "order ready" toast links all keep working.

| Page | Pills |
|---|---|
| Orders | Received · Ready · **On the road** · Completed · Cancelled · Unpaid (only while something is unpaid) · All |
| Returns | Pending · Completed · Cancelled · All |
| Deliveries | Coming up · Ready · On the road · Return pickups · Completed |
| Payments (two pages) | **Rider cash** (count = riders to settle) · **Invoices**. Invoices also keeps its own Cash / Online switch. |

Each pill carries its live count. "Ready" turns green while above zero.

**Received = every order still open** (this was already so). Ready and On the road are parts of it, so an open order can be counted in Received and in one of the other two. The sidebar Orders badge equals Received.

### On the road (Step 1b, built)

Problem found in use: when a rider took a home delivery, the Food status still said "Ready for delivery". The rider's name was saved, but the status label never looked at it (the kitchen status stays `ready` until the order is delivered, by design).

Fix, one rule used everywhere (`isOnTheRoad` / `isWaitingToLeave` in `lib/kitchen.ts`):

| State | Meaning | Where you see it |
|---|---|---|
| **Ready** | Food ready and still waiting: a pickup waiting for the customer, or a delivery nobody has taken yet | Orders ▸ Ready pill (green row), Deliveries ▸ Ready |
| **On the road** | A home delivery a rider has taken, not yet delivered | Orders ▸ On the road pill, status badge "On the road" with a truck icon, Fulfilment column "Name · on the road since 3:40", order window "On the road · Name", kitchen board card, Deliveries ▸ On the road |

An order is in exactly one of Ready or On the road, the same split as the Deliveries page. Pickup orders never go "on the road". Same two words on every screen. When the rider marks it delivered it moves to Completed as before.

### Smooth open / close and the logo (Step 1e, built)

Problem: when the sidebar opened or closed, items jumped. Labels, group headings and badges were switched on and off instantly while the width was still sliding, and the group headings changed every group's height at that moment, so everything below them moved.

Fix (`AdminLayout.tsx`, `styles.css`):

- Labels, group headings, badges and the brand text now **fade** (200 ms) instead of appearing and disappearing.
- Each group heading has a **fixed height**; the thin divider of the collapsed rail sits in the same slot, so nothing moves vertically.
- The width slide uses a softer curve; the mobile backdrop fades in and out instead of popping.
- A remembered "collapsed" sidebar no longer visibly slides shut on every page load (animations switch on after the saved state is applied).
- Respects "reduce motion" in the system settings.
- **Logo hover:** only the logo **symbol** reacts (not the "Mithara" text next to it). It spins one full turn smoothly (with a small grow and a soft gold glow) while the pointer is on it. When the pointer leaves, it spins back the same smooth way and settles with a tiny overshoot. Only on devices with a real pointer (not touch).
- **Logo size:** a little smaller (symbol 40 px to 32 px, "Mithara" text 16 px to 13 px, "Admin" 12 px to 11 px), and the symbol is centred over the menu icons in the collapsed rail.

## 4. The outcome language (Step 1 built the colours; Step 2 completes it)

Every order ends in one of these. The same word and the same colour must be used on the Orders table, the order window, Returns, Deliveries and Invoices.

| What happened | Words | Colour |
|---|---|---|
| Food ready, waiting to leave | **Ready for pickup** / **Ready for delivery** | green |
| A rider has it | **On the road** | grey (in progress) |
| Delivered / collected, nothing wrong | **Delivered** / **Collected** | green |
| Delivered, then a return is open | **Return in progress** | amber |
| Delivered, then money went back | **Returned · ₹X refunded** (or **Completed · part returned**) | grey |
| Goods swapped | **Replaced**, **Exchanged** | violet |
| Refund still owed | **Refund due** | red |
| Never delivered | **Cancelled** (plus "refund due" if it was paid) | red |

Built in Step 1:

- Added two tones to `lib/adminTones.ts`: `warn` (amber) and `info` (violet). Colour language comment updated.
- `lib/returns.ts`: `OUTCOME_CLASS` and `RETURN_BADGE_CLASS` now use them (Exchanged and Replaced = violet; In progress, "Replacement pending", "Exchange pending", "Old item to collect" = amber).
- One word for finished everywhere: **Completed** (Returns "Closed" and Deliveries "Done" were renamed).

Note on the existing "Replaced" badge: it already existed (`returnBadgesOf`) but was grey like everything else. Step 1 fixes it with colour only; no logic changed.

## 5. Step 2: handle the whole cycle inside the order (not built yet)

Goal: the owner opens an order and can finish everything about it **without leaving it.**

### 5.1 One timeline instead of two progress bars

Replace `OrderProgress` + `ReturnProgress` with a single vertical timeline in the order window:

```
Received → Paid → Ready → Out for delivery → Delivered
                                   └─ Return raised → Picked up → Back at store → Refund paid
                                   └─ Replacement ordered → Replacement delivered
Cancelled shows where and why it stopped
```

Files to start from: `components/admin/OrderProgress.tsx`, `components/admin/ReturnProgress.tsx`, `lib/orderFlow.ts`, `lib/returns.ts`.

### 5.2 One "Next step" button at the top of the order window

Always shows the single thing to do now:

| Order state | Button |
|---|---|
| Received | Accept / Mark ready |
| Ready (home delivery) | Hand to rider |
| Ready (pickup) | Mark collected |
| Delivered, return open, pickup pending | Mark picked up |
| Return picked up | Mark received at store |
| Refund pending | Pay refund |
| Replacement pending | Open replacement order |

The refund, receive-at-store and exchange-finish dialogs already exist (`PayRefundDialog`, `ReceiveAtStoreDialog`, `ExchangeFinishDialog` on the Returns page). Move them somewhere shared and call them from `OrderReturnsPanel` so the Returns page and the order window use the same dialogs.

### 5.3 Link original and replacement orders

- On the replacement order: "Replacement for #1234" (clickable).
- On the original: "Replaced by #1240" (clickable).
- Same for exchanges.

### 5.4 A "Returns" pill on Orders

Orders pills become: Received · Ready · **Returns** (orders with an open return case) · Completed · Cancelled · Unpaid · All.
The Returns page stays as the complete case list, but daily work happens from the order.

### 5.5 Cancelled and paid

If a cancelled order was paid, show **Cancelled · refund due** (red) and put "Pay refund" as the Next step. Today cancelling does not record a refund.

## 6. Step 3: later, only if wanted

- A single "Order story" print / share view for disputes.
- Show credit notes in the order timeline (Invoices ▸ credit notes link).
- Filter chip "Outcome" on Orders ▸ Completed / All (Delivered / Returned / Replaced / Cancelled) instead of more pills.
- Remove the Returns sidebar item once the Returns pill on Orders is trusted.
- Payments ▸ **Day-end** pill (cash in the drawer, the day's totals) from the navigation plan's Phase 2.
- A one-line "₹X refunds waiting" on Payments that links to the order.

## 7. What changed in Step 1 (files)

| File | Change |
|---|---|
| `src/components/admin/AdminLayout.tsx` | Sub-menus, open/close memory (`mithara-admin-nav-open`), arrow buttons and nested items removed. Flat items with a live badge. Counts: received orders, ready deliveries, open returns. |
| `src/components/admin/TabPills.tsx` | **New.** Shared pill row with live counts. |
| `src/routes/admin/orders.tsx` | Own pill markup replaced by `TabPills`. Unpaid pill hidden when empty. |
| `src/routes/admin/returns.tsx` | Heading replaced by pills with counts. "Closed" renamed "Completed". |
| `src/routes/admin/deliveries.tsx` | Heading replaced by pills with counts. History and Settle-up buttons added to header. "Done" renamed "Completed". |
| `src/lib/adminTones.ts` | New `warn` (amber) and `info` (violet) tones. |
| `src/lib/returns.ts` | Outcome and badge colours use the new tones. |
| `src/components/admin/AdminLayout.tsx` (Steps 1c, 1d) | Rider-cash badge (from `cod_balances`, refreshed live on order and cash-collection changes, and every 30 s). Step 1d: one **Payments** item replaces Settle-up and Invoices; Returns moved up; `alsoActive` lights an item on several pages. |
| `src/components/admin/PaymentsTabs.tsx` | **New (1d).** Rider cash / Invoices pill row used by both pages. |
| `src/components/admin/TabPills.tsx` | A pill can now open another page (`to`). |
| `src/routes/admin/settle-up.tsx`, `invoices.tsx` | Page title is now "Payments" and the pill row is added. Nothing else changed. |
| `src/lib/cashSettlement.ts` | New `ridersHoldingMoney` rule. |
| `src/components/admin/AdminLayout.tsx`, `src/styles.css` (Step 1e) | Smooth sidebar open / close, the logo hover spin (spins back on leave) and the smaller logo. Backups: `*.before-smooth-sidebar-upgrade`, `*.before-logo-hover-upgrade`, `*.before-logo-symbol-only-upgrade`. |
| `src/lib/kitchen.ts` | **Step 1b.** New `isOnTheRoad` and `isWaitingToLeave`; `readyLabel` says "On the road" once a rider has the order. |
| `src/routes/admin/orders.tsx` | **Step 1b.** New "On the road" pill; Ready pill now means "still waiting"; status badge, row highlight, Fulfilment column and order window say "On the road". |

Backups of the changed files are alongside them as `*.before-flat-sidebar-upgrade` (Step 1) and `*.before-on-the-road-upgrade` (Step 1b: `orders.tsx`, `kitchen.ts`) and `*.before-settle-up-sidebar-upgrade` (Step 1c) and `*.before-payments-upgrade` (Step 1d: `AdminLayout.tsx`, `TabPills.tsx`, `settle-up.tsx`, `invoices.tsx`, `deliveries.tsx`, `cashSettlement.ts`), the same convention as earlier updates. No database change.

## 8. Check it works (Step 1)

1. Sidebar shows no arrows; Orders, Kitchen, Deliveries, Returns, Invoices are each one click.
2. Orders badge equals the **Received** pill count. Deliveries badge equals the **Ready** pill count on Deliveries. Returns badge equals the **Pending** pill count.
3. Place a test order: the Orders badge goes up without refreshing.
4. Open each page with `?tab=` links (for example `/admin/orders?tab=ready`): the right pill is highlighted.
5. **Payments** is in the sidebar for Owner, Manager and Counter and lights up on both Rider cash and Invoices. Returns sits under Deliveries. History is a button on Deliveries (Owner / Manager) and in the sidebar for the Counter. A rider who has delivered a cash order and not settled makes the Payments badge and the Rider cash pill show 1; after Settle up both clear. The Invoices page shows the same Rider cash number.
6. Collapse the sidebar: a coloured dot shows where a badge was.
7. Mobile: the menu opens, items close it, pills scroll sideways when they do not fit.
8. Home delivery: kitchen marks ready, then the order is in **Ready** and the badge is green. The rider taps Take, then the order moves to **On the road**, the badge says "On the road" with the rider's name, and the Ready count drops by one while the On the road count goes up by one. The rider marks delivered, then it is in **Completed**.
9. Pickup order marked ready: stays in **Ready** until collected, never in On the road.
10. Collapse and expand the sidebar several times: labels and headings fade, no item jumps up or down. Reload while collapsed: it opens already collapsed without sliding. On a phone: the menu slides in and the dark backdrop fades. Hover the logo: it spins and glows; move away: it spins back and settles.
11. Return a delivered order and replace another: the violet / amber / grey badges read clearly on the Orders table.

Verified while building: `vite build` passes; `tsc` reports one error in `lib/returns.ts` (`fetchReturnSummaries` fallback query) that was in the project before this change and is untouched.

## 9. Open decisions

1. Orders pill name: keep **Completed** (covers delivered and collected), or rename to **Delivered**? Completed was kept for now so one word means "finished" everywhere.
2. Keep **Returns** in the sidebar after Step 2, or fold it fully into Orders?
3. Should the sidebar badges be optional per person (Settings), or always on?
