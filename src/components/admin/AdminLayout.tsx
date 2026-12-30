import React, { useState, useEffect, useMemo, useRef } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard,
  ShoppingBag,
  ChefHat,
  Users,
  FileText,
  TrendingUp,
  UtensilsCrossed,
  Sliders,
  LogOut,
  ExternalLink,
  Menu as MenuIcon,
  X,
  ChevronLeft,
  ChevronRight,
  Timer,
  Truck,
  Undo2,
  UserCog,
  Wallet,
} from "lucide-react";
import { useAuth, signOut, refreshStaffRoles } from "../../lib/auth";
import { prefetchForRoles } from "../../lib/prefetch";
import { fetchRiderAccounts, ridersHoldingMoney } from "../../lib/cashSettlement";
import {
  canAccess,
  roleSummary,
  wantsAdminNotifications,
  wantsNewOrderAlert,
  wantsLateOrderAlert,
  wantsReadyOrderAlert,
  type AdminSection,
} from "../../lib/roles";
import { supabase } from "../../lib/supabase";
import { CASH_ACCOUNTS_CACHE_KEY, SETTINGS_CACHE_KEY, cacheSet } from "../../lib/adminCache";
import { unwrapSetting, isStoreClosed, DEFAULT_STORE_SETTINGS } from "../../lib/settings";
import { AdminGuard } from "./AdminGuard";
import { DownloadDesktopApp } from "./DownloadDesktopApp";
import { EmailInfo } from "./EmailInfo";
import { ChangePasswordGate } from "./ChangePasswordGate";
import { NewOrderAlert, OrderSoundToggle } from "./NewOrderAlert";
import { LowStockWatcher } from "./LowStockAlert";
import { ReadyOrderWatcher } from "./ReadyOrderAlert";
import { LateOrderWatcher } from "./LateOrderAlert";
import { NotificationBell, NotificationsWatcher } from "./NotificationCenter";
import { toast } from "sonner";
import logoText from "../../assets/mithara-logo.png";
import logoIcon from "../../assets/mithara-icon.png";

/**
 * The sidebar is one flat list: no sub-menus. Pages that have several lists (Orders, Returns, Deliveries) show them as
 * pills at the top of the page, with live counts (see TabPills). The sidebar only carries a small badge on the three
 * items where someone is waiting on you.
 */
type NavBadge = "received" | "d_ready" | "returns" | "settle";

type NavItem = {
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  section: AdminSection;
  /** Small live number on the item: what is waiting for this person. */
  badge?: NavBadge;
  /** Also lit up while on these pages (an item that is made of several pages, e.g. Payments). */
  alsoActive?: string[];
  /** Not listed in the sidebar when this person can open this page (by href): it is a button on that page instead.
   *  Stands alone in the sidebar for people who cannot open that page (e.g. the Counter's Settle-up). */
  livesUnder?: string;
};

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  // Grouped the way an order actually travels, so things that belong together sit together:
  // order comes in -> kitchen cooks it -> delivery takes it out.
  // Money (Payments) comes next, then customers and sales figures, then shop setup.
  {
    title: "Overview",
    items: [{ label: "Dashboard", href: "/admin/dashboard", icon: LayoutDashboard, section: "dashboard" }],
  },
  {
    title: "Orders & delivery",
    items: [
      { label: "Orders", href: "/admin/orders", icon: ShoppingBag, section: "orders", badge: "received" },
      { label: "Kitchen", href: "/admin/kitchen", icon: ChefHat, section: "kitchen" },
      { label: "Deliveries", href: "/admin/deliveries", icon: Truck, section: "deliveries", badge: "d_ready" },
      // A return belongs to an order, so it sits with them.
      { label: "Returns", href: "/admin/returns", icon: Undo2, section: "returns", badge: "returns" },
      // Delivery history is a button in the Deliveries page header for anyone who can open Deliveries.
      {
        label: "Delivery history",
        href: "/admin/delivery-tracking",
        icon: Timer,
        section: "delivery-tracking",
        livesUnder: "/admin/deliveries",
      },
    ],
  },
  {
    title: "Money",
    items: [
      // One place for money: Rider cash (cash and UPI riders are carrying: the Settle-up page) and Invoices.
      // The number is how many riders still hold money that is not settled. The pages share one pill row (PaymentsTabs).
      {
        label: "Payments",
        href: "/admin/settle-up",
        icon: Wallet,
        section: "settle-up",
        badge: "settle",
        alsoActive: ["/admin/invoices"],
      },
    ],
  },
  {
    title: "Customers & sales",
    items: [
      { label: "Customers", href: "/admin/customers", icon: Users, section: "customers" },
      { label: "Reports", href: "/admin/revenue", icon: TrendingUp, section: "revenue" },
    ],
  },
  {
    title: "Shop setup",
    items: [
      { label: "Menu", href: "/admin/menu", icon: UtensilsCrossed, section: "menu" },
      { label: "Staff", href: "/admin/staff", icon: UserCog, section: "staff" },
      { label: "Settings", href: "/admin/settings", icon: Sliders, section: "settings" },
    ],
  },
];

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, roles, isOwner, displayName } = useAuth();
  // Only the pages this person's roles allow.
  const navGroups = useMemo(() => {
    const allowed = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => canAccess(roles, i.section)) }));
    const allowedHrefs = new Set(allowed.flatMap((g) => g.items.map((i) => i.href)));
    return allowed
      .map((g) => ({
        ...g,
        // A "livesUnder" item leaves the sidebar when this person can open the page it lives under.
        items: g.items.filter((i) => !(i.livesUnder && allowedHrefs.has(i.livesUnder))),
      }))
      .filter((g) => g.items.length > 0);
  }, [roles]);
  const currentPath = useRouterState({ select: (s) => s.location.pathname });
  // The page on screen (changes only when the new page is ready), used to replay the entrance animation once.
  const shownPath = useRouterState({ select: (s) => (s.resolvedLocation ?? s.location).pathname });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [newOrdersCount, setNewOrdersCount] = useState<number>(0);
  const [deliveryReady, setDeliveryReady] = useState<number>(0);
  const [returnsOpen, setReturnsOpen] = useState<number>(0);
  const [ridersToSettle, setRidersToSettle] = useState<number>(0);
  // The counts effect below runs once; this ref lets it see what the logged-in person may open.
  const accessRef = useRef({ deliveries: false, returns: false, settle: false });
  accessRef.current = {
    deliveries: canAccess(roles, "deliveries"),
    returns: canAccess(roles, "returns"),
    settle: canAccess(roles, "settle-up"),
  };
  const [manualClosed, setManualClosed] = useState<boolean>(false);
  const [cutoffTime, setCutoffTime] = useState<string>("");
  const [reopenTime, setReopenTime] = useState<string>("");
  // Re-evaluate the cutoff window every 20 s so the pill flips the moment the cutoff passes.
  const [, setClockTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setClockTick((n) => n + 1), 20_000);
    return () => clearInterval(t);
  }, []);
  // Closed by the holiday switch OR currently inside the cutoff window.
  const holidayMode = isStoreClosed({
    ...DEFAULT_STORE_SETTINGS,
    holiday_mode: manualClosed,
    order_cutoff_time: cutoffTime,
    order_reopen_time: reopenTime,
  }).closed;
  // Desktop only: collapse the sidebar to an icon rail. Remembered between visits.
  const [collapsed, setCollapsed] = useState(false);
  // Animations switch on only after the saved state is applied, so a remembered "collapsed" sidebar does not
  // visibly slide shut every time a page loads.
  const [sidebarReady, setSidebarReady] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("mithara-admin-sidebar") === "collapsed");
    } catch {
      /* storage unavailable — default to expanded */
    }
    const raf = requestAnimationFrame(() => setSidebarReady(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("mithara-admin-sidebar", next ? "collapsed" : "expanded");
      } catch {
        /* ignore */
      }
      return next;
    });
  };
  const c = collapsed;

  // Cursor-follow glow on every .adm-card.

  useEffect(() => {
    // The numbers on the sidebar: orders received and not yet handed over, deliveries ready to take, open returns.
    const fetchCount = async () => {
      const head = (table: string) => supabase.from(table).select("*", { count: "exact", head: true });
      const [received, ready, open] = await Promise.all([
        head("orders").eq("status", "new"),
        accessRef.current.deliveries
          ? head("orders").eq("delivery_type", "delivery").eq("status", "new").eq("kitchen_status", "ready").is("out_for_delivery_by", null)
          : Promise.resolve(null),
        accessRef.current.returns
          ? head("order_returns").in("status", ["pending_refund", "pending_replacement", "pending_exchange"])
          : Promise.resolve(null),
      ]);
      if (received.count !== null) setNewOrdersCount(received.count);
      if (ready && ready.count !== null) setDeliveryReady(ready.count);
      if (open && open.count !== null) setReturnsOpen(open.count);
      // Riders who are holding cash / UPI (or are owed refunds) that has not been settled with the shop.
      if (accessRef.current.settle) {
        const accounts = await fetchRiderAccounts();
        if (accounts) {
          setRidersToSettle(ridersHoldingMoney(accounts).length);
          cacheSet(CASH_ACCOUNTS_CACHE_KEY, accounts); // the Payments page opens instantly with this
        }
      }
    };

    const fetchQuickStats = async () => {
      // Sidebar numbers and shop settings load at the same time (they used to wait for each other).
      await Promise.all([fetchCount(), fetchHoliday()]);
    };

    const fetchHoliday = async () => {
      const { data: rows } = await supabase
        .from("site_settings")
        .select("key, value");
      // The table is tiny. Keep every row so the Settings page can open instantly.
      if (rows) cacheSet(SETTINGS_CACHE_KEY, rows);

      rows?.forEach((row) => {
        const val = unwrapSetting(row.value);
        if (row.key === "holiday_mode") setManualClosed(val === true);
        if (row.key === "order_cutoff_time") setCutoffTime(typeof val === "string" ? val : "");
        if (row.key === "order_reopen_time") setReopenTime(typeof val === "string" ? val : "");
      });
    };

    fetchQuickStats();
    const interval = setInterval(fetchQuickStats, 30000);

    // Update the Store live / closed pill the moment settings change (this tab or another).
    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel(`admin-store-pill-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "site_settings" }, () => void fetchHoliday())
        .subscribe();
    } catch {
      /* the 30 s refresh above still keeps it current */
    }
    const onSaved = () => void fetchHoliday();
    window.addEventListener("mithara:settings-saved", onSaved);

    // Keep the sidebar numbers live: any order or return being added, handed over, cancelled or deleted (here, on another
    // screen, or straight in the database) re-counts after a moment. The 30 s refresh above is only a backup.
    let countTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleCount = () => {
      if (countTimer) clearTimeout(countTimer);
      countTimer = setTimeout(() => void fetchCount(), 300);
    };
    let ordersChannel: ReturnType<typeof supabase.channel> | null = null;
    try {
      ordersChannel = supabase
        .channel(`admin-nav-orders-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, scheduleCount)
        .on("postgres_changes", { event: "*", schema: "public", table: "order_returns" }, scheduleCount)
        .on("postgres_changes", { event: "*", schema: "public", table: "cod_collections" }, scheduleCount)
        .subscribe();
    } catch {
      /* the 30 s refresh still keeps it current */
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchCount();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      if (countTimer) clearTimeout(countTimer);
      if (ordersChannel) supabase.removeChannel(ordersChannel);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(interval);
      window.removeEventListener("mithara:settings-saved", onSaved);
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  // Warm the pages this person can open so even their first visit shows data immediately.
  const roleKey = roles.join(",");
  useEffect(() => {
    if (roleKey) void prefetchForRoles(roleKey.split(",") as typeof roles);
  }, [roleKey]);

  // A role change or "disable" by the Owner applies within a couple of minutes (the database enforces it at once).
  useEffect(() => {
    if (isOwner) return;
    const id = window.setInterval(() => void refreshStaffRoles(), 120_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshStaffRoles();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isOwner]);

  const handleSignOut = async () => {
    try {
      await signOut();
      toast.success("Signed out of Mithara Admin");
      window.location.href = "/admin/login";
    } catch {
      toast.error("Error signing out");
    }
  };

  const currentItem = ALL_ITEMS.find(
    (i) => currentPath === i.href || currentPath.startsWith(i.href + "/")
  );
  const shownName = displayName || user?.email?.split("@")[0] || "Administrator";
  const initial = (shownName[0] ?? "A").toUpperCase();

  const pillClass = `inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors sm:px-3.5 sm:text-[13px] ${
        holidayMode
          ? "border-rose-500/25 bg-rose-500/10 text-rose-700 hover:bg-rose-500/15"
          : "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15"
      }`;
  const pillInner = (
    <>
      <span className="relative flex h-2 w-2">
        <span
          className={`relative inline-flex h-2 w-2 rounded-full ${
            holidayMode ? "bg-rose-500" : "bg-emerald-500"
          }`}
        />
      </span>
      {holidayMode ? "Store closed" : "Store live"}
    </>
  );
  // Only the Owner can change the store's open/closed state (in Settings); everyone else just sees it.
  const StorePill = isOwner ? (
    <Link to="/admin/settings" title="Change in Settings" className={pillClass}>
      {pillInner}
    </Link>
  ) : (
    <span className={pillClass} title="Store status">
      {pillInner}
    </span>
  );

  return (
    <AdminGuard>
      <div className="admin-theme adm-canvas flex min-h-[100dvh] overflow-x-clip text-foreground">
        {/* Mobile header */}
        <div className="fixed top-0 right-0 left-0 z-40 flex h-16 items-center justify-between gap-2 bg-[#282345] px-3 pt-[env(safe-area-inset-top)] text-white shadow-lg sm:px-4 lg:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              onClick={() => setMobileOpen(!mobileOpen)}
              aria-label="Toggle navigation"
              className="shrink-0 rounded-xl bg-white/10 p-2.5 text-white hover:bg-white/15"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}
            </button>
            <img src={logoText} alt="Mithara" className="h-3.5 w-auto min-w-0 object-contain" />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {wantsAdminNotifications(roles) && <NotificationBell tone="dark" />}
            <OrderSoundToggle tone="dark" />
            {StorePill}
          </div>
        </div>

        {/* Sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-50 flex w-[17rem] max-w-[85vw] flex-col bg-[#282345] text-white ${
            sidebarReady ? "transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none" : ""
          } lg:sticky lg:top-0 lg:h-[100dvh] lg:shrink-0 lg:translate-x-0 ${
            c ? "lg:w-[4.75rem]" : "lg:w-[17rem]"
          } ${mobileOpen ? "translate-x-0" : "-translate-x-full"}`}
        >
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
            <div className="absolute inset-0 bg-pattern opacity-60" />
            <div className="absolute -bottom-32 -left-24 h-72 w-72 rounded-full bg-[#d39c54]/15 blur-3xl" />
          </div>

          {/* Collapse / expand (desktop) */}
          <button
            onClick={toggleCollapsed}
            aria-label={c ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!c}
            title={c ? "Expand sidebar" : "Collapse sidebar"}
            className="absolute top-[1.6rem] -right-3 z-10 hidden h-6 w-6 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-md transition-colors hover:border-[#d39c54] hover:text-[#a8691d] lg:flex"
          >
            {c ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
          </button>

          {/* Brand */}
          <div className="relative flex h-20 items-center justify-between overflow-hidden px-[1.375rem]">
            <div className="flex items-center gap-2.5">
              {/* The still box is what the pointer touches, so the spinning symbol never flickers at its corners. */}
              <span className="adm-logo-hit inline-flex h-8 w-8 shrink-0">
                <img src={logoIcon} alt="" className="adm-logo h-full w-full object-contain" />
              </span>
              <div className={`flex flex-col leading-none transition-opacity duration-200 motion-reduce:transition-none ${c ? "lg:opacity-0" : ""}`}>
                <img src={logoText} alt="Mithara" className="h-[13px] w-auto object-contain" />
                <span className="mt-1 text-[11px] font-medium text-white/60">
                  Admin
                </span>
              </div>
            </div>
            <button
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="text-white/60 hover:text-white lg:hidden"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Nav */}
          <nav className={`adm-nav-scroll ${c ? "adm-nav-collapsed" : ""} relative flex-1 space-y-6 overflow-x-hidden overflow-y-auto px-3 py-4`}>
            {navGroups.map((group) => (
              <div key={group.title}>
                {/* Same height in both states, so nothing below it moves while the sidebar opens or closes. */}
                <div className="relative mb-2 h-4 px-3">
                  <p
                    className={`truncate text-xs leading-4 font-medium text-white/55 transition-opacity duration-200 motion-reduce:transition-none ${
                      c ? "lg:opacity-0" : ""
                    }`}
                  >
                    {group.title}
                  </p>
                  <div
                    className={`absolute inset-x-3 top-1/2 hidden h-px bg-white/10 transition-opacity duration-200 motion-reduce:transition-none lg:block ${
                      c ? "opacity-100" : "opacity-0"
                    }`}
                    aria-hidden
                  />
                </div>
                <div className="space-y-1">
                  {group.items.map((item) => {
                    const on = [item.href, ...(item.alsoActive ?? [])].some((h) => currentPath === h || currentPath.startsWith(h + "/"));
                    const Icon = item.icon;
                    const n =
                      item.badge === "received"
                        ? newOrdersCount
                        : item.badge === "d_ready"
                          ? deliveryReady
                          : item.badge === "returns"
                            ? returnsOpen
                            : item.badge === "settle"
                              ? ridersToSettle
                              : 0;
                    const badgeMeaning =
                      item.badge === "received"
                        ? "received"
                        : item.badge === "d_ready"
                          ? "ready to take"
                          : item.badge === "settle"
                            ? n === 1
                              ? "rider to settle"
                              : "riders to settle"
                            : "need action";
                    return (
                      <Link
                        key={item.href}
                        to={item.href}
                        onClick={() => setMobileOpen(false)}
                        title={c ? (n > 0 ? `${item.label} (${n} ${badgeMeaning})` : item.label) : undefined}
                        aria-label={n > 0 ? `${item.label}, ${n} ${badgeMeaning}` : item.label}
                        aria-current={on ? "page" : undefined}
                        className={`group relative flex items-center justify-between overflow-hidden rounded-xl py-2.5 pr-3 pl-4 text-[15px] font-semibold transition-colors duration-200 ${
                          on ? "bg-[#d39c54] text-[#1c1733]" : "text-white/75 hover:bg-white/5 hover:text-white"
                        }`}
                      >
                        <span className="flex items-center gap-3">
                          <Icon
                            className={`h-5 w-5 shrink-0 transition-colors duration-200 ${
                              on ? "text-[#1c1733]" : "text-white/55 group-hover:text-[#ebb976]"
                            }`}
                          />
                          <span
                            className={`whitespace-nowrap transition-opacity duration-200 motion-reduce:transition-none ${c ? "lg:opacity-0" : ""}`}
                          >
                            {item.label}
                          </span>
                        </span>
                        {/* Small number: what is waiting. The pills on each page say what the number is made of. */}
                        {n > 0 && (
                          <span
                            aria-hidden="true"
                            className={`flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-bold transition-opacity duration-200 motion-reduce:transition-none ${
                              c ? "lg:opacity-0" : ""
                            } ${on ? "bg-[#1c1733] text-white" : item.badge === "d_ready" ? "bg-[#059669] text-white" : "bg-[#d39c54] text-[#1c1733]"}`}
                          >
                            {n}
                          </span>
                        )}
                        {/* Narrow icon-only sidebar: a dot instead of the number. */}
                        {n > 0 && (
                          <span
                            aria-hidden="true"
                            className={`absolute top-1.5 right-2 hidden h-2.5 w-2.5 rounded-full ring-2 ring-[#282345] transition-opacity duration-200 motion-reduce:transition-none lg:block ${
                              c ? "opacity-100" : "opacity-0"
                            } ${item.badge === "d_ready" ? "bg-[#059669]" : "bg-[#d39c54]"}`}
                          />
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          {/* User */}
          <div className={`relative border-t border-white/10 p-4 ${c ? "lg:p-3" : ""}`}>
            <DownloadDesktopApp collapsed={c} />
            <div className={`flex items-center gap-3 rounded-xl bg-white/5 p-2.5 ${c ? "lg:flex-col lg:gap-2" : ""}`}>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-gold text-sm font-bold text-[#1c1733]">
                {initial}
              </div>
              <div className={`min-w-0 flex-1 ${c ? "lg:hidden" : "adm-fade-in"}`}>
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-[13px] font-semibold text-white">{shownName}</p>
                  {user?.email && <EmailInfo email={user.email} />}
                </div>
                <p className="text-xs text-[#ebb976]/80">{roleSummary(roles)}</p>
              </div>
              <button
                onClick={handleSignOut}
                title="Log out"
                aria-label="Log out"
                className="rounded-lg p-2 text-white/60 transition-colors hover:bg-white/10 hover:text-white"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </aside>

        <div
          aria-hidden
          className={`fixed inset-0 z-40 bg-[#1c1733]/50 transition-opacity duration-300 motion-reduce:transition-none lg:hidden ${
            mobileOpen ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
          onClick={() => setMobileOpen(false)}
        />

        {/* Content */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 hidden h-16 items-center justify-between border-b border-border bg-background/80 px-8 backdrop-blur-md lg:flex">
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Admin</span>
              <span className="text-muted-foreground/50">/</span>
              <span key={currentItem?.label} className="adm-page font-semibold text-foreground">
                {currentItem?.label ?? "Console"}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {wantsAdminNotifications(roles) && <NotificationBell />}
              <OrderSoundToggle />
              {StorePill}
              <Link
                to="/"
                target="_blank"
                className="group inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-2 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Storefront
              </Link>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1600px] flex-1 p-3 pt-[calc(4rem+env(safe-area-inset-top)+0.75rem)] sm:p-4 sm:pt-[calc(4rem+env(safe-area-inset-top)+1rem)] lg:p-8 lg:pt-8">
            <div key={shownPath} className="adm-page">
              {children}
            </div>
          </main>
        </div>
        {wantsNewOrderAlert(roles) && <NewOrderAlert />}
        {wantsAdminNotifications(roles) && <LowStockWatcher />}
        {wantsReadyOrderAlert(roles) && <ReadyOrderWatcher />}
        {wantsLateOrderAlert(roles) && <LateOrderWatcher />}
        {wantsAdminNotifications(roles) && <NotificationsWatcher />}
        <ChangePasswordGate />
      </div>
    </AdminGuard>
  );
}
