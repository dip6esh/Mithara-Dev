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
All round-one changes are confined to `src/routes/admin/orders.tsx`. The original file is kept next to it as `src/routes/admin/orders.tsx.before-table-upgrade`. To undo, copy that file back over `orders.tsx` (or use git to revert the file). Once you are happy with the new version, delete the backup file.

## Design note
The table already had 7 columns, so improvements merge into existing cells where possible rather than adding columns. Only one new column (Fulfilment & timing) is added.
