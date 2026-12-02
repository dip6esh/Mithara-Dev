# Updating the desktop app

The Windows app updates itself from inside: it checks GitHub Releases a few seconds after opening
(and every 4 hours), and offers **Update now / Later**. "Update now" downloads, restarts and installs
by itself. Staff can also check by hand: use **Help → Check for updates…** in the menu bar at the top of the window, or press
**Ctrl + Shift + U**.

## What needs an update — and what doesn't
- Website changes (pages, fixes, kitchen checklist, roles…): **nothing to do**. The app shows the live
  site, so every PC already has them the moment Vercel finishes deploying.
- Changes to the desktop shell itself (`desktop/` folder: splash, menus, window behaviour): do the steps below.

## Stale site files (fixed in 1.1.4)
Before 1.1.4 the app could keep an old saved copy of the website's files after a Vercel deployment and show
"We couldn't open the console". From 1.1.4 it clears them on every start and on Reload (sign-in is kept).
If a PC with an older version shows that message, delete the `Cache`, `Code Cache` and `GPUCache` folders in
`%APPDATA%\Mithara Admin`, then install 1.1.4.

## Releasing a new desktop version
1. In `desktop/package.json` raise `"version"` (for example `1.1.0` → `1.1.1`). It must be higher than
   what is installed, and each version can be released only once.
2. Commit and push to `main`.
3. GitHub → **Actions → Build Windows app → Run workflow**.
4. When it finishes (green tick), a new Release appears under the repo's **Releases**. Every PC with the
   Setup version offers the update within a few hours, or immediately via Help → Check for updates…

## One-time note
The first updater-enabled version (1.1.0) must be installed by hand on each PC, once. Updates come
from inside the app after that. The portable `.exe` cannot update itself; use the Setup version.
