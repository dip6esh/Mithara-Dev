# Orders Table Improvements

Goal: let staff see the important details of an order in the Orders table itself, so they don't have to switch to the Kitchen, Deliveries or Customers tabs unless they want more detail.

File: `src/routes/admin/orders.tsx`. Every item below uses data already on the order, so no new database queries or migrations are needed unless stated.

## Status

| # | Improvement | Status |
|---|---|---|
| 1 | Fulfilment column (delivery or pickup, area, who is delivering) | Done |
| 2 | Timing (ready by, overdue, waiting, handed over) | Done |
| 3 | Kitchen progress in the Status cell (items prepared) | Done |
| 4 | Better Items cell (first two items, +N more, inline notes) | Done |
| 5 | Customer context (New / Repeat badge) | Planned |
| 6 | Order flags (Replacement, Exchange, admin note icon) | Planned |
| 7 | Total breakdown on hover | Planned |
| 8 | Payment time under the badge | Planned |
| 9 | More row actions (Call, Mark handed over) | Planned |
| 10 | Expandable row with mini timeline | Planned |

## Done in this round

### 1. Fulfilment column
Shows Pickup or Delivery. For deliveries it shows the area and pincode from `address_snapshot`. Once a rider takes the order it shows the rider's name and the time (`out_for_delivery_by_name`, `out_for_delivery_at`). A ready delivery order that nobody has taken shows "No rider yet". Delivery type is no longer shown under Total.

### 2. Timing
Shown in the Fulfilment column:
- Being prepared: "Ready by 4:30 PM" with minutes left, turning red as "Overdue 8 min" (`ready_by`).
- New and not accepted yet: "Waiting 6 min" (`accepted_at` empty). Turns red at 15 min.
- Ready: "Ready since 4:20 PM" (`ready_at`).
- Finished: "Handed over 4:42 PM" (`delivered_at`).

The table re-evaluates every 30 seconds so the minutes stay current. On a database without migration 027 (no `accepted_at` column) the "Waiting" line is skipped.

### 3. Kitchen progress
In the Status cell, "In the kitchen" is replaced by "3/5 items prepared" with a thin progress bar (`order_items.prepared_at`, via `itemProgress`). Shows "Not accepted yet" when the kitchen hasn't accepted the order. Single-item orders keep the plain "In the kitchen" text.

### 4. Items cell
Shows the first two items and "+N more", plus total quantity. The first item note (or the customer's checkout note) is shown inline, truncated, with "+N" if there are more, instead of the generic "Customer note" chip. Hover shows all notes.

## Round 2: Delayed orders

| # | Improvement | Status |
|---|---|---|
| D1 | "Delayed by X min" wording instead of "Should be ready now" | Done |
| D2 | One-tap +5 / +10 / +15 min on a delayed order (Kitchen board) | Done |
| D3 | One soft sound plus a non-blocking toast when an order goes late, with the same +5 / +10 / +15 buttons | Done |

**D1.** Once the promised time passes, the label counts up in red: "Delayed by 8 min" (Kitchen board, Deliveries and the Orders table). There is no "Due now" step and no grace period: the card flips to red "Delayed by 1 min" the moment the time ends. Changed in `etaLabel` in `src/lib/kitchen.ts`, so Kitchen and Deliveries match.

**D2.** On the Kitchen board, a delayed order's time strip turns red and shows "Needs longer?" with **+5 min, +10 min, +15 min** and "Other…" (opens the usual time box). Each tap sets a new ready time counting from now. It can be used again if the order runs late again.

**Bug avoided.** The database only recalculates `ready_by` when the minutes differ from before, so "+10" on an order that already had 10 min would have done nothing. `changePrepTime` in `src/hooks/useKitchenOrders.ts` now also sends `ready_by` explicitly. This also fixes "Change time" when the same minutes are picked again.

**D3.** A watcher (`src/components/admin/LateOrderAlert.tsx`, mounted in `AdminLayout.tsx`) checks for accepted orders that are past their ready time and not marked ready, with no grace period. It plays **one** soft, low "bom-bom" sound (`playLateOrderSound`, a fourth sound distinct from the new-order bell, stock pluck and ready ping, and it follows the same mute switch) and shows a toast that does not block the screen: "#1042 is running late · was due 4:30 PM · Needs longer? +5 +10 +15 min".
- The toast stays until someone taps a button or the X. It disappears by itself if the order becomes ready, is handed over, or gets more time on another device.
- It alerts again only if the new time also passes. The red "Delayed by" badge stays on the cards either way.
- If more than 3 orders go late at once, one summary toast appears instead ("4 orders are running late").
- The sound is in **Settings → Alert sound** as a fourth test button, "Order running late", and it follows that card's mute switch and volume slider.
- Opening the app never plays a sound for orders that were already late; they just show the red badge.
- Shown to Owner, Manager, Counter and Kitchen (same people as the new-order alert). Not shown to delivery-only staff, who cannot change the time. Change `wantsLateOrderAlert` in `src/lib/roles.ts` to alter this.
- It wakes up at the exact moment the next promised time passes (a timer), so the toast and sound arrive together with the red "Delayed by" label. It also checks on every order change, when the tab becomes visible, and every 30 s as a fallback.

## Round 4: No grace period, exact timing (version 44)

The first version waited a minute after the ready time (showing "Due now") and the toast could arrive up to 30 s after that, so the card could look idle for up to a minute and a half. Now:
- "Due now" is gone. The moment the time ends the card shows red "Delayed by 1 min" and counts up (Kitchen board, Deliveries, Orders table).
- The toast and sound fire at that same moment.
- New shared clock `src/hooks/useNow.ts`: ticks every 30 s and also updates at the exact moment the next ready time passes. Used by the Kitchen board, Deliveries and the Orders table.
- `etaLabel` / `isDelayed` in `src/lib/kitchen.ts` use a new `minutesLate` (first minute reads "1 min").
- `LateOrderAlert.tsx` sets a timer for the next promised time.

Undo round 4: delete `src/hooks/useNow.ts`, then copy each `*.before-no-grace-upgrade` file back: `src/lib/kitchen.ts`, `src/routes/admin/kitchen.tsx`, `src/routes/admin/orders.tsx`, `src/routes/admin/deliveries.tsx`, `src/components/admin/LateOrderAlert.tsx`.

## Round 5: Clearer columns (version 45)

The table now reads in sections, with a thin group label row above the headers and a divider between groups:

| Group | Column | What it shows |
|---|---|---|
| Order | Order | Order number and date/time placed |
| Order | Customer | Name and phone |
| Order | Items | First two items, +N more, notes |
| Fulfilment & kitchen | **Fulfilment** | Delivery or Pickup, area, who is delivering, "Handed over 4:42 PM" |
| Fulfilment & kitchen | **Prep time** | The kitchen's timing only: "Waiting for kitchen · 6 min since ordered", "Ready by 4:30 PM · 12 min left", "Was due 4:30 PM · Delayed by 8 min", "Ready since 4:20 PM", "Ready at 4:20 PM" (after handover) |
| Payment | Total | Amount (and Net after a return) |
| Payment | **Payment status** | Whether it is paid: Paid, Collect ₹X, Awaiting payment, or the refund outcome |
| Payment | **Payment mode** | How: Online (UPI / Card), In person (Cash / UPI / Card), At handover (Cash or UPI), plus the Demo badge |
| Status | **Food status** | The old "Status": order stage, Ready badge, kitchen progress, return badges |
| Status | Actions | WhatsApp, view |

Notes:
- "Handed over" time moved from the timing column to Fulfilment, since it is about the handover, not preparation. Prep time is only about the kitchen.
- The table has 10 columns, so on small screens it scrolls sideways. Cell padding was tightened to keep it compact.
- Only `src/routes/admin/orders.tsx` changed.

Undo round 5: copy `src/routes/admin/orders.tsx.before-column-split-upgrade` back over `orders.tsx`.

## Planned for later

### 5. Customer context
A "New" or "Repeat · 4th order" badge next to the name, counted by phone number from the loaded orders. Only counts orders on the loaded page, so it is approximate unless a small count query is added.

### 6. Order flags
Small tags for Replacement and Exchange (`is_replacement`, `is_exchange`), and a note icon when `admin_notes` is set, with the text in a tooltip.

### 7. Total breakdown on hover
"₹1,240 = items ₹1,100 + delivery ₹60 + tax ₹80", plus a one-word hint such as "incl. delivery" or "free delivery".

### 8. Payment time
"paid 3:05 PM" under the payment badge from `paid_at`, to show whether money was collected before or at handover.

### 9. More row actions
A Call button, and a quick "Mark handed over" that shows "Collect ₹X" when payment is due.

### 10. Expandable row
A chevron that expands the row to show full items, the address and a mini timeline (received, accepted, ready, handed over) inline. The modal would then be only for editing and refunds.

## How to undo
Round 3 (late-order reminder): delete `src/components/admin/LateOrderAlert.tsx`, then copy each `*.before-late-alert-upgrade` file back over its original: `src/lib/roles.ts`, `src/components/admin/AdminLayout.tsx`, `src/lib/orderSound.ts`, `src/routes/admin/settings.tsx`. This returns to the state after round 2.

Round 2 (delayed orders): copy each `*.before-delay-upgrade` file back over its original: `src/lib/kitchen.ts`, `src/hooks/useKitchenOrders.ts`, `src/routes/admin/kitchen.tsx`, `src/routes/admin/orders.tsx`. This returns to the state after round 1.

Round 1 (table improvements): copy `src/routes/admin/orders.tsx.before-table-upgrade` over `orders.tsx`. To undo both rounds, do round 1 only (it holds the original `orders.tsx`) and restore the other three files from `*.before-delay-upgrade`.

Round 1 changes are confined to `src/routes/admin/orders.tsx` (backup: `orders.tsx.before-table-upgrade`). Or use git to revert files. Once you are happy, delete the backup files.

## Design note
The table already had 7 columns, so improvements merge into existing cells where possible rather than adding columns. Only one new column (Fulfilment & timing) is added.

## Round 6: group header row removed
The Orders table no longer shows the top row of group labels (Order / Fulfilment & kitchen / Payment / Status). Only the single row of column names remains: Order, Customer, Items, Fulfilment, Prep time, Total, Payment status, Payment mode, Food status, Actions. The thin dividers between column sections are unchanged.
Undo: copy `src/routes/admin/orders.tsx.before-no-group-header-upgrade` over `orders.tsx`. Only that file changed.

## Round 7: column divider lines removed
The thin vertical lines separating the column sections in the Orders table (header and body rows) are removed. Columns now sit side by side with no partitions.
Undo: copy `src/routes/admin/orders.tsx.before-no-dividers-upgrade` over `orders.tsx`. Only that file changed.

## Round 8: more columns
The Orders table now has 14 columns instead of 10: Order, Customer, Contact, Items, Kitchen notes, Fulfilment, Prep time, Total, Payment status, Payment mode, Food status, Items prepared, WhatsApp, Details.
- Customer name and phone number are now separate columns (Customer, Contact).
- Kitchen notes (item notes and the customer's checkout note) moved out of the Items cell into their own column.
- The "x/y items prepared" progress bar moved out of the Food status cell into its own column.
- The WhatsApp button and the eye button (complete order details) each have their own column.
Undo: copy `src/routes/admin/orders.tsx.before-more-columns-upgrade` over `orders.tsx`. Only that file changed.

## Round 9: column widths (no more squeezing)
With 14 columns the browser was squashing cells: order numbers and customer names broke over two lines, kitchen notes were cut short and the Items prepared column was pushed out of view. Now:
- The table never shrinks below the width of its content, so when the screen is narrow it scrolls sideways instead of squeezing columns.
- Order (number and date), Customer, Contact, Total, Payment status, Payment mode, Food status and Items prepared stay on one line.
- Items has a fixed width, and Kitchen notes has a fixed width where long notes wrap onto two lines (the full text shows on hover).
Undo: copy `src/routes/admin/orders.tsx.before-column-widths-upgrade` over `orders.tsx`. Only that file changed.

## Round 10: colour clean-up across the admin
Colour is now kept only where it separates sections (Kitchen display and Settings, untouched) or means something: green = success, red = warning. Everything else is neutral, with gold used only as the brand accent (primary buttons, order numbers, selected tab or chip).
- New `src/lib/adminTones.ts`: one shared set of tones (success, danger, neutral, muted) for badges and notices.
- `lib/orderFlow.ts` and `lib/returns.ts`: payment, return and refund badge maps now use those tones ("Collect ₹", pending, replacement, exchange, refunded are neutral; "refund due" is red).
- Orders: status badges (Order received etc.), Demo badge, prep timing, Items prepared bar (was purple), notes, and the return notice box (was violet).
- Deliveries, Returns, Exchange dialog: blue and violet badges and info boxes, and amber warning boxes, made neutral.
- Dashboard: blue and gold status pills, Low stock and New chips made neutral; the Baklava tile (here and on Menu) changed from purple to brand indigo.
- Revenue: replacement cost figure (was blue) made neutral; sales bars changed from bright orange to brand gold.
- Menu, Invoices, Customers, Staff, Delivery tracking, Returns panel, Return progress, New order alert, Low stock alert, Notification centre, Return dialog: amber used as a status or decoration made neutral.
Undo: use the previous zip (number 49). Kitchen and Settings were not changed.

## Round 11: ready time updates instantly on the kitchen board
Changing the time on a ticket ("Change time", "+5 / +10 / +15 min", or accepting an order with a time) now shows at once and stays correct, instead of sometimes needing a refresh. Three causes were fixed, all in the kitchen board's data code:
- A board refresh or live update that was already on its way (carrying the old time) could undo the new time on screen. A time change is now protected until the database row that includes it arrives (or 15 s pass, then the board re-syncs by itself). Ticks on items already worked this way; times did not.
- If the live connection (Supabase Realtime) dropped, the board only re-checked every 45 s. It now re-checks every 5 s while disconnected, and refetches the moment the connection is back.
- The "Ready in ~X min" / "Delayed by" labels were worked out against a clock that could be up to 30 s old. The clock now refreshes the moment any ready time changes (this also helps the Orders page and Dashboard).
Files: `src/hooks/useKitchenOrders.ts`, `src/hooks/useNow.ts`.
Undo: copy `useKitchenOrders.ts.before-instant-time-upgrade` and `useNow.ts.before-instant-time-upgrade` over the originals (same folder).

## Round 12: Deliveries page opens faster (nothing added that costs time)
Every change here removes work; nothing new runs in the background.
- Sign-in warm-up (`src/lib/prefetch.ts`): it used to fetch the 200 OLDEST delivery orders with all their items. It now runs the same two small queries the page uses (every open delivery + the 15 most recently handed over), through one shared function `fetchDeliveriesBoard()` in `src/lib/deliveryStats.ts`. The saved copy is now small and current.
- A return, refund or credit-note change used to reload the whole page (both order queries plus the pickup and refund lookups). Now only the pickup jobs and refund balance reload. Orders are re-fetched only as a safety net when 40 s or more have passed since their last fetch (same 45 s fallback and tab-return refresh as before). Orders still update live as before.
- New database migration `supabase/migrations/029_deliveries_recent_index.sql` (run it once in the Supabase SQL editor): a small index so "the 15 most recently handed over" no longer reads and sorts every completed order. It covers only completed home deliveries, so it adds almost nothing to writes. Rollback: `supabase/rollbacks/029_rollback_deliveries_recent_index.sql`.
Not changed: "My deliveries" (delivery staff) still loads the chosen range, up to 1,000 rows.
Files: `src/routes/admin/deliveries.tsx`, `src/lib/prefetch.ts`, `src/lib/deliveryStats.ts`.
Undo: copy `deliveries.tsx.before-faster-open-upgrade` and `prefetch.ts.before-faster-open-upgrade` over the originals (same folders), and run the 029 rollback.

## Round 13: clearer order details popup
The popup that opens when you click an order was rebuilt to read top to bottom: who, what, where, money, kitchen, notes. It uses only data already loaded with the order, so it opens as fast as before and runs no extra queries. All buttons work as before.
- Header: order number, Pickup or Delivery (plus Exchange / Replacement / Demo when they apply), placed time, and two chips: the food status (Order received, Accepted, Preparing, Ready, Handed over, Cancelled) and the payment status. Return badges sit beside them.
- Next step, directly under the header: one short line and the button to press (Mark handed over, Cash / UPI, Complete exchange), or a plain line saying what is happening (for home delivery, who has it and whether to collect at the door).
- Customer (name, phone, email, WhatsApp) and Delivery or Pickup (address, delivery instructions, delivery person, left and delivered times) side by side.
- Items with the bill right under them: each item with its note, then subtotal, delivery, tax and the total (the total now appears once, not three or four times).
- Kitchen: status, accepted time, prep time, ready by (with "Ready in ~X min" or "Delayed by X min"), ready time, and items prepared (x of y).
- Payment in one place: how and when it was paid, the invoice with a View invoice link, and Undo payment.
- Notes: the customer's note and the staff note together ("Shown on the Kitchen screen and KOT").
- Small footer: Cancel order / Restore order, and Undo hand over.
- Plainer words: Pays at hand over, Items, Delivery, Customer, Staff note, Undo hand over.
- Removed from the popup: the four-step tracker (Received / Paid / Ready / Handed over) and the green "Ready" banner, because the header chips and the Kitchen card now say the same thing.
File: `src/routes/admin/orders.tsx`.
Undo: copy `orders.tsx.before-details-popup-upgrade` over `orders.tsx` (same folder).

## Round 14: clearer first line for home-delivery orders in the details popup
The line "Waiting for the kitchen" was too vague (it covered three different situations). It now says the real state: "Kitchen hasn't accepted this order yet", "Accepted · ready by 4:04 am", or "Being prepared · ready by 4:04 am". The lines for Ready ("Ready · waiting for a delivery person") and Out for delivery are unchanged.
File: `src/routes/admin/orders.tsx`.
Undo: copy `orders.tsx.before-delivery-line-upgrade` over `orders.tsx` (same folder).

## Round 15: proper order cancellation (reason, refund, kitchen and delivery alerts)
Before, "Cancel order" only changed the status. Now:
- Cancel box (Owner / Manager): pick a reason (customer changed mind, kitchen can't make it, item out of stock, payment problem, duplicate order, other) plus an optional note. If the kitchen had started, tick "The food was already made" to keep those items out of stock. If the customer had PAID, choose Refund now (cash / UPI / bank transfer / card + optional reference) or Refund later. The box lists what will happen before you confirm.
- Refund tracking: a paid order that is cancelled shows "Refund due" (red) until the refund is recorded with "Record refund" (Owner, Manager, Counter) in the order popup; afterwards it shows "Refunded" with method, reference, who and when. Orders cancelled before this feature show "Refund not recorded" and can be recorded the same way.
- Order popup for a cancelled order: reason, note, who and when, refund status, and a "Message customer on WhatsApp" button with the message already written.
- Invoice: unchanged on purpose. The invoice stays on record, marked Cancelled, and no credit note is issued (Revenue already leaves cancelled orders out, so a credit note would subtract the sale twice). Check with your accountant whether a paid, cancelled order needs a credit note.
- Restore: a cancelled order whose refund is already paid cannot be restored (it would double-count the money); a pending refund is simply voided when the order is restored.
- Kitchen Display: if the kitchen had already accepted or started the order, a red "CANCELLED · stop preparing" banner (with a sound) stays on screen until someone taps "OK, got it". Orders the kitchen had not touched just disappear as before. If the screen was offline when the cancel happened, the banner appears as soon as it reconnects.
- Deliveries: a delivery person who had taken the order gets "cancelled, bring it back, nothing to collect" (with a sound); others just see "Order X was cancelled".
- Database: run `supabase/migrations/033_order_cancellation.sql` once in the Supabase SQL editor. It adds the `order_cancellations` table, the `cancel_order` and `pay_cancellation_refund` functions, the restore guard, the "food already made" stock rule, and lets the Kitchen role see orders cancelled in the last 3 hours (so its screen can show the banner). Rollback: `supabase/rollbacks/033_rollback_order_cancellation.sql`.
- Not included: the customer's own account page does not show cancellation or refund status yet.
Files: `src/lib/cancellations.ts`, `src/components/admin/CancelDialogs.tsx` (new); `src/routes/admin/orders.tsx`, `kitchen.tsx`, `deliveries.tsx`, `src/hooks/useKitchenOrders.ts`.
Undo: copy each `*.before-cancellation-upgrade` file over its original (same folder), delete the two new files, and run the 033 rollback.
- Stock on restore: if a cancelled order is restored after "The food was already made" was ticked, the items are not taken out of stock a second time (they were never given back).

## Round 16: delete menu items and their photos for good, variant details, no duplicate items
Run `supabase/migrations/034_delete_menu_items_for_good.sql` once in the Supabase SQL editor first. Rollback: `supabase/rollbacks/034_rollback_delete_menu_items_for_good.sql`.
- Delete (Owner / Manager): the trash button on a menu item now opens a box that lists what will go (the item and its details, its price options, its photos). "Delete for good" removes the item, all its price rows and its photo files from Supabase in one safe step. Past orders, invoices, credit notes, revenue and analytics are not affected: each order line keeps its own copy of the item's name and price, and only the link to the product is cleared.
- Save first (optional): the same box has "Save its details and photos first". It downloads a CSV in the Import format (details, every variant with price, quantity, weight, ingredients, allergens) plus the photo files. To put the item back, choose that CSV and the photos together in Import / Export. Items are matched by category and name, so importing the same item again updates it and never creates a second copy; the importer also refuses to run twice for the same chosen file.
- No two items share a name: the form refuses a second item with the same name in the same category, and the database enforces it too (if your menu already had duplicates the database rule is skipped with a notice until you rename them). "Duplicate" now creates "Name (Copy)", "Name (Copy 2)", and so on.
- One photo per item or variant: Duplicate no longer copies the photo (add a new one). Replacing or removing a photo, or removing a variant, deletes the old file from storage after saving, but only if no other item or variant uses it. A photo file is never removed if something still points at it.
- Variant details: each variant (when an item has several) has its own Details: quantity, weight, ingredients, allergens, allergen notes. Empty means the item's own value is used. They are saved, copied by Duplicate, and included in CSV export and import (new columns pack_quantities, pack_weights, pack_ingredients, pack_allergens, pack_allergen_details; use "|" between variants and ";" between ingredients or allergens inside one variant). The public website does not show variant details yet.
- Clean up (new button next to Import / Export): "Remove N items for good" clears items that were deleted the old way (rows and photos), and "Check photos" lists photo files nothing uses (photos from the last hour are skipped) and deletes them on request.
- If migration 034 is not run yet, saving still works (details are skipped with a notice) and Delete shows a message telling you to run it.
Files: new `src/components/admin/DeleteMenuItemDialog.tsx`, `MenuCleanupDialog.tsx`, `src/lib/menuItemExport.ts`; changed `src/routes/admin/menu.tsx`, `src/components/admin/VariantEditor.tsx`, `MenuImportDialog.tsx`, `src/lib/menuCsv.ts`, `menuImages.ts`, `types.ts`.
Undo: copy each `*.before-delete-items-upgrade` file over its original (same folder), delete the three new files, and run the 034 rollback.
