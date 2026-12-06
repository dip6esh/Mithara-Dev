# Admin UI refresh (versions 73, 74 and 75)

Goal: make the admin look clean and modern like a good restaurant-POS dashboard, and stop it looking like a generic generated template. Rule used throughout: one accent colour (indigo), everything else neutral, red = problem, green = done, gold kept for the brand only.

## What changed

### Motion and decoration removed (`src/styles.css`)
- Cards no longer lift, glow or follow the cursor on hover. Clickable cards only change their border.
- Sections and cards no longer fade and slide in one after another. A page change is a short fade (0.18s).
- Table rows no longer fade in, and the gold stripe on row hover is now a quiet grey tint.
- Icon tiles no longer wiggle, the hero sheen and floating animations are off, and buttons no longer get a shadow on hover.
- Input focus ring is indigo instead of gold.
- Still animated: press feedback on buttons, modal pop-ins, new-order alerts, the bell, the urgent-order ring.

### One card style (`src/styles.css`)
- Every `adm-card` / `adm-panel` is white, 1px border, 16px radius, no resting shadow. One rule, so every admin page follows it without editing each page.

### Numbers (`src/styles.css`)
- Tabular numbers are now on in the admin, so amounts line up in columns.

### Light sidebar and mobile header (`src/components/admin/AdminLayout.tsx`) (replaced in version 75: the dark brand sidebar is back)
- Sidebar is white with a thin border instead of dark indigo. Removed the gold glow blob, background pattern and glowing gold bar.
- Active item: soft indigo tint with indigo text and icon. Hover: light grey.
- Group labels and the role label are small sentence-case text instead of tracked all-caps.
- Count badges are indigo; "ready" stays green.
- Avatar is flat indigo. Logo icon no longer spins on hover.
- Mobile top bar is white with a bottom border; the menu overlay no longer blurs the page.
- Storefront button no longer lifts on hover; the "Store live" dot no longer pings.
- The cursor-spotlight listener was removed from the admin layout and the customer profile page. `src/components/admin/useCardSpotlight.ts` is now unused and can be deleted.

### Shared admin components
- `src/components/admin/ui.tsx`
  - Status chips: "needs action" is solid indigo, "in progress" and "neutral" are grey, "done" is green, "problem" is red.
  - Buttons and the refresh button hover grey instead of gold.
  - Page title is no longer serif-class based; added `PANEL_TITLE` and `PANEL_SUBTITLE`.
  - New `Panel` component: title, one grey line, optional link on the right, content. Use it for every titled block.
- `src/components/admin/StatCard.tsx`
  - Flat card: small grey label with a plain grey icon, big bold number, one grey line under it. No tinted icon square, no gold hover arrow.
  - The `tone` prop is still accepted so old callers compile, but it no longer changes colour.
  - This also changes the stat tiles on the customer account page, since they share the component.

### Dashboard (`src/routes/admin/dashboard.tsx`)
- Title is "Dashboard" with the date underneath (matches the sidebar label). The "Good morning" greeting was removed.
- Row 1: four flat KPI cards: Today's revenue (with change vs yesterday), Orders today, To collect, In the kitchen.
- Row 2: Weekly revenue bar chart (today's bar solid indigo, other days pale, dashed gridlines, ₹ axis) next to a Kitchen queue (New / Preparing / Ready with thin bars).
- Row 3: Orders to hand over next to Restock.
- Same data and same queries as before, so no change to loading speed.

## Not done yet
- Product thumbnails in a "Top selling" list (decided to wait).
- Orders, Kitchen, Menu, Revenue, Customers, Settings pages still contain some hard-coded gold and per-page colours. They already get the new card style, motion removal and tabular numbers, but a colour clean-up pass on each is still to do.
- This was built without running the app (no dependencies installed in the build environment), so please run `npm run dev` and check the dashboard, sidebar (desktop, collapsed and mobile) and the customer account page.

## Files touched
- src/styles.css
- src/components/admin/ui.tsx
- src/components/admin/StatCard.tsx
- src/components/admin/AdminLayout.tsx
- src/routes/admin/dashboard.tsx
- src/routes/account/profile.tsx
- docs/ADMIN_UI_REFRESH.md (this file)


---

# Version 74: richer dashboard in plain words

Goal: the dashboard should show the numbers a shop owner actually looks at, fill the screen, and read clearly for someone who is not technical. Layout idea taken from a restaurant-POS dashboard. Same colour rules as version 73.

## What changed (`src/routes/admin/dashboard.tsx`)

Page opens with "Dashboard" and the line "<today's date>. Here is how the shop is doing today."

Row 1, four numbers:
- **Active orders**: received orders not handed over yet, with "2 new, 1 preparing, 1 ready" underneath. Opens the kitchen.
- **Today's revenue**: with "Up 12% from yesterday" / "Down 5% from yesterday" (green / red text).
- **Orders today**: with "12 yesterday" for comparison.
- **Payment pending**: money still to collect, with "3 orders not paid yet".

Row 2:
- **Revenue this week**: 7-day bar chart, today's bar solid and labelled "Today", ₹ axis, total for the week under the title.
- **Pickup or delivery**: donut with today's order count in the middle, plus Pickup / Delivery counts and percentages.

Row 3:
- **Orders to hand over**: same list and buttons as before (hand over, collect and hand over, WhatsApp, expandable details), now narrower.
- **Top selling items**: the 5 most ordered items in the last 7 days, with "N sold" and a bar.
- **Menu**: short list of menu items with category and price. Items that are sold out or low come first with a red "Sold out" chip or "N left". The title shows "N to restock". This replaces the old Restock panel.

Row 4, full width:
- **Recent orders**: the 8 latest orders (not abandoned online payments), newest first. On wide screens it is a table: Order, Customer, Items, Type, Placed, Total, Status. On phones and tablets each order is a small card. Status words: New, Preparing, Ready, Handed over, Cancelled.

## Other changes
- The old Kitchen queue panel is gone; its counts now sit under "Active orders".
- `src/components/admin/AdminLayout.tsx`: the page content now goes up to 1600px wide (was 1400px) so big screens are used better. This applies to every admin page.

## Good to know
- The dashboard still loads the latest 200 orders (unchanged, to keep it fast). "Top selling" and "Recent orders" are worked out from those 200, so on a very busy week the top-selling counts can be a little low.
- No product photos (still undecided). No "new customers" card, because that cannot be told reliably from the latest 200 orders.
- Built without running the app. Please run `npm run dev` and check the dashboard on desktop, tablet and phone widths.

## Files touched in version 74
- src/routes/admin/dashboard.tsx
- src/components/admin/AdminLayout.tsx
- docs/ADMIN_UI_REFRESH.md


---

# Version 75: brand sidebar back

The light sidebar from version 73 is gone. The original dark indigo sidebar is back, with its gold-line texture, soft gold glow, dark mobile top bar and gold accents, because that is the Mithara brand. Only small improvements were kept on top of it.

## What changed (`src/components/admin/AdminLayout.tsx`)
- Restored: dark indigo background, texture pattern, gold glow in the bottom corner, dark mobile top bar, gold avatar, gold count badges, gold sub-menu line.
- Group labels (Orders, Menu, and so on) are now small sentence-case text instead of tiny tracked capitals, and a little brighter so they are easier to read.
- The active page has a flat gold bar (the glow around it is gone), and its name is bolder so it stands out more.
- Inactive menu items are slightly brighter for better contrast on the dark background.
- The logo no longer spins when you hover it, and the avatar no longer pops up on hover. The role under the name is sentence case.
- The mobile menu overlay no longer blurs the page (lighter to draw).
- Kept from version 73: no pulsing dot on "Store live", no cursor-spotlight listener, Storefront button without the lift, content up to 1600px wide.

## Files touched in version 75
- src/components/admin/AdminLayout.tsx
- docs/ADMIN_UI_REFRESH.md


---

# Version 85: pop-up cards in the dashboard style

Goal: the pop-ups (order received, order details, confirmations ...) look like the dashboard cards instead of a separate dark-style design.

## The look
White card, 1px border, 16px radius, soft shadow. Sans-serif titles (no serif), a cream round icon tile next to the title, one grey line under it, a round close button. Labels are sentence case (no tiny tracked capitals). Status uses the same chips as the dashboard. Buttons are the indigo pill (main) and outlined pill (everything else). Selected choices are indigo, not gold.

## How it is built
- `src/components/admin/ui.tsx`: new `MODAL_CARD`, `MODAL_BODY`, `MODAL_FOOTER`, `MODAL_SECTION`, `MODAL_LABEL`, `CloseButton` and `ModalHeader`. Use these for any new pop-up. `MODAL_CARD` carries its own admin theme, so it also looks right when a pop-up is rendered outside the admin layout.
- `src/styles.css`: one rule gives every `.adm-modal` the card radius, border and shadow, so pop-ups not rewritten one by one (menu, customers, import and so on) still follow the new card shape.

## Rewritten
New order received (with the prep-time chooser), order details, create phone / walk-in order, confirmation box, accept / change prep time, late-order toast, settle-up and "where did the UPI go" dialogs.
Class-level restyle (same layout, new colours and buttons): cancel and refund dialogs, receive-at-store, delete menu item, menu cleanup, menu import, return case dialog.

## Files touched in version 85
- src/components/admin/ui.tsx, NewOrderAlert.tsx, PrepTimePicker.tsx, PrepTimeDialog.tsx, ConfirmDialog.tsx, LateOrderAlert.tsx, CancelDialogs.tsx, ReceiveAtStoreDialog.tsx, DeleteMenuItemDialog.tsx, MenuCleanupDialog.tsx, MenuImportDialog.tsx, ReturnCaseDialog.tsx, CashSettleSection.tsx
- src/routes/admin/orders.tsx, deliveries.tsx
- src/styles.css
