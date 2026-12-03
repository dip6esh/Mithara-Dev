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
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Timer,
  Truck,
  Undo2,
  UserCog,
} from "lucide-react";
import { useAuth, signOut, refreshStaffRoles } from "../../lib/auth";
import { prefetchForRoles } from "../../lib/prefetch";
import { fetchPickupData } from "../../lib/returns";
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
import { SETTINGS_CACHE_KEY, cacheSet } from "../../lib/adminCache";
import { unwrapSetting, isStoreClosed, DEFAULT_STORE_SETTINGS } from "../../lib/settings";
import { AdminGuard } from "./AdminGuard";
import { ChangePasswordGate } from "./ChangePasswordGate";
import { NewOrderAlert, OrderSoundToggle } from "./NewOrderAlert";
import { LowStockWatcher } from "./LowStockAlert";
import { ReadyOrderWatcher } from "./ReadyOrderAlert";
import { LateOrderWatcher } from "./LateOrderAlert";
import { NotificationBell, NotificationsWatcher } from "./NotificationCenter";
import { toast } from "sonner";
import logoText from "../../assets/mithara-logo.png";
import logoIcon from "../../assets/mithara-icon.png";
import { useCardSpotlight } from "./useCardSpotlight";

/**
 * A sub-menu line shown under a sidebar item while that item is open. `tab` is the ?tab= value the page opens on
 * (the pages read it from the address, so the sidebar, the browser's Back button and shared links all agree).
 */
type NavChild = {
  label: string;
  href: string;
  tab?: string;
  /** The list the page shows when no ?tab= is given. */
  isDefault?: boolean;
  /** Live number shown on the line. `d_*` are the delivery lists. */
  count?: "received" | "ready" | "awaiting" | "d_coming" | "d_ready" | "d_road" | "d_pickups";
  /** Only listed while it has something in it (or while it is the open one). */
  hideIfEmpty?: boolean;
};

type NavItem = {
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  section: AdminSection;
  children?: NavChild[];
  /** Sits under this sidebar item (by href) when the person can open both; stands alone otherwise. */
  nestUnder?: string;
  /** The shorter name used once it sits inside the parent's sub-menu. */
  nestedLabel?: string;
};

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  // Grouped the way an order actually travels, so things that belong together sit together:
  // order comes in -> kitchen cooks it -> delivery takes it out (and the delivery history sits right under it).
  // After the sale come returns and bills. Customers and sales figures, then shop setup, follow.
  {
    title: "Overview",
    items: [{ label: "Dashboard", href: "/admin/dashboard", icon: LayoutDashboard, section: "dashboard" }],
  },
  {
    title: "Orders & delivery",
    items: [
      {
        label: "Orders",
        href: "/admin/orders",
        icon: ShoppingBag,
        section: "orders",
        children: [
          { label: "Received", href: "/admin/orders", tab: "new", isDefault: true, count: "received" },
          { label: "Ready", href: "/admin/orders", tab: "ready", count: "ready" },
          { label: "Handed over", href: "/admin/orders", tab: "completed" },
          { label: "Cancelled", href: "/admin/orders", tab: "cancelled" },
          { label: "Unpaid", href: "/admin/orders", tab: "pending_payment", count: "awaiting", hideIfEmpty: true },
          { label: "All", href: "/admin/orders", tab: "all" },
        ],
      },
      { label: "Kitchen", href: "/admin/kitchen", icon: ChefHat, section: "kitchen" },
      {
        label: "Deliveries",
        href: "/admin/deliveries",
        icon: Truck,
        section: "deliveries",
        // In the order a delivery person thinks about the day: what is coming, what to take now, what is on the road.
        children: [
          { label: "Coming up", href: "/admin/deliveries", tab: "coming", count: "d_coming" },
          { label: "Ready", href: "/admin/deliveries", tab: "ready", isDefault: true, count: "d_ready" },
          { label: "On the road", href: "/admin/deliveries", tab: "road", count: "d_road" },
          { label: "Pickups", href: "/admin/deliveries", tab: "pickups", count: "d_pickups" },
          { label: "Done", href: "/admin/deliveries", tab: "done" },
        ],
      },
      {
        label: "Delivery history",
        href: "/admin/delivery-tracking",
        icon: Timer,
        section: "delivery-tracking",
        nestUnder: "/admin/deliveries",
        nestedLabel: "History",
      },
    ],
  },
  {
    title: "Returns & bills",
    items: [
      {
        label: "Returns",
        href: "/admin/returns",
        icon: Undo2,
        section: "returns",
        children: [
          { label: "Pending", href: "/admin/returns", tab: "action", isDefault: true },
          { label: "Closed", href: "/admin/returns", tab: "completed" },
          { label: "Cancelled", href: "/admin/returns", tab: "cancelled" },
          { label: "All", href: "/admin/returns", tab: "all" },
          { label: "Settle-up", href: "/admin/returns", tab: "settle" },
        ],
      },
      {
        label: "Invoices",
        href: "/admin/invoices",
        icon: FileText,
        section: "invoices",
        children: [
          { label: "Cash", href: "/admin/invoices", tab: "cash", isDefault: true },
          { label: "Online", href: "/admin/invoices", tab: "online" },
        ],
      },
    ],
  },
  {
    title: "Customers & sales",
    items: [
      { label: "Customers", href: "/admin/customers", icon: Users, section: "customers" },
      { label: "Revenue", href: "/admin/revenue", icon: TrendingUp, section: "revenue" },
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
        // A "nestUnder" item moves into its parent's sub-menu when this person can open the parent too.
        items: g.items
          .filter((i) => !(i.nestUnder && allowedHrefs.has(i.nestUnder)))
          .map((i) => {
            const nested = allowed
              .flatMap((x) => x.items)
              .filter((n) => n.nestUnder === i.href)
              .map((n): NavChild => ({ label: n.nestedLabel ?? n.label, href: n.href }));
            return nested.length ? { ...i, children: [...(i.children ?? []), ...nested] } : i;
          }),
      }))
      .filter((g) => g.items.length > 0);
  }, [roles]);
  const currentPath = useRouterState({ select: (s) => s.location.pathname });
  // The list picked inside a page (?tab=...), so the matching sub-menu line can light up.
  const currentTab = useRouterState({
    select: (s) => {
      const t = (s.location.search as Record<string, unknown> | undefined)?.tab;
      return typeof t === "string" ? t : undefined;
    },
  });
  // The page on screen (changes only when the new page is ready), used to replay the entrance animation once.
  const shownPath = useRouterState({ select: (s) => (s.resolvedLocation ?? s.location).pathname });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [newOrdersCount, setNewOrdersCount] = useState<number>(0);
  const [readyCount, setReadyCount] = useState<number>(0);
  const [awaitingCount, setAwaitingCount] = useState<number>(0);
  const [deliveryCounts, setDeliveryCounts] = useState({ coming: 0, ready: 0, road: 0, pickups: 0 });
  // The counts effect below runs once; these refs let it see who is logged in and what they may open.
  const deliveryAccessRef = useRef({ allowed: false, onlyMine: false, myId: null as string | null });
  deliveryAccessRef.current = {
    allowed: canAccess(roles, "deliveries"),
    onlyMine: roles.includes("delivery"),
    myId: user?.id ?? null,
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

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("mithara-admin-sidebar") === "collapsed");
    } catch {
      /* storage unavailable — default to expanded */
    }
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

  // Which menu items with a sub-menu are open (by href). The person can open / close each one with its arrow;
  // the item you navigate into opens by itself. Remembered between visits.
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try {
      const raw = localStorage.getItem("mithara-admin-nav-open");
      // First visit on this computer: start with Orders open, so its counts (Received, Ready) are in view.
      if (raw === null) setOpenMap((prev) => ({ "/admin/orders": true, ...prev }));
      else {
        const saved = JSON.parse(raw);
        if (saved && typeof saved === "object") setOpenMap((prev) => ({ ...saved, ...prev }));
      }
    } catch {
      /* storage unavailable or unreadable: start with everything closed */
    }
  }, []);
  const changeOpen = (fn: (prev: Record<string, boolean>) => Record<string, boolean>) =>
    setOpenMap((prev) => {
      const next = fn(prev);
      try {
        localStorage.setItem("mithara-admin-nav-open", JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  const toggleOpen = (href: string) => changeOpen((prev) => ({ ...prev, [href]: !prev[href] }));
  // Going to a page opens the menu item it belongs to (so you always see where you are).
  useEffect(() => {
    const owner = navGroups
      .flatMap((g) => g.items)
      .find(
        (i) =>
          (i.children?.length ?? 0) > 1 &&
          [i.href, ...(i.children ?? []).map((k) => k.href)].some((h) => currentPath === h || currentPath.startsWith(h + "/")),
      );
    if (owner) changeOpen((prev) => (prev[owner.href] ? prev : { ...prev, [owner.href]: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPath, navGroups]);

  // Cursor-follow glow on every .adm-card.
  useCardSpotlight();

  useEffect(() => {
    // The number on the Orders menu item: orders received and not yet handed over.
    const fetchCount = async () => {
      const head = () => supabase.from("orders").select("*", { count: "exact", head: true });
      const [received, ready, awaiting] = await Promise.all([
        head().eq("status", "new"),
        head().eq("status", "new").eq("kitchen_status", "ready"), // marked ready by the kitchen, not handed over yet
        head().eq("status", "pending_payment"),
      ]);
      if (received.count !== null) setNewOrdersCount(received.count);
      if (ready.count !== null) setReadyCount(ready.count);
      if (awaiting.count !== null) setAwaitingCount(awaiting.count);

      // Numbers for the Deliveries lists: one small lookup of the open home deliveries, counted here.
      const acc = deliveryAccessRef.current;
      if (acc.allowed) {
        const { data } = await supabase
          .from("orders")
          .select("kitchen_status, accepted_at, out_for_delivery_by")
          .eq("delivery_type", "delivery")
          .eq("status", "new")
          .limit(300);
        if (data) {
          let coming = 0;
          let ready = 0;
          let road = 0;
          for (const r of data) {
            const isReady = r.kitchen_status === "ready";
            const accepted = !!r.accepted_at || r.kitchen_status === "preparing" || isReady;
            if (!accepted) continue; // not accepted by the kitchen yet: delivery staff do not see it
            if (!isReady) coming++;
            else if (!r.out_for_delivery_by) ready++;
            else if (!acc.onlyMine || r.out_for_delivery_by === acc.myId) road++;
          }
          setDeliveryCounts((prev) => ({ ...prev, coming, ready, road }));
        }
      }
    };

    // Items to collect from customers (a heavier lookup, so only on the 30-second refresh).
    const fetchPickupCount = async () => {
      if (!deliveryAccessRef.current.allowed) return;
      try {
        const pk = await fetchPickupData();
        setDeliveryCounts((prev) => ({ ...prev, pickups: pk.tasks.length }));
      } catch {
        /* the Pickups line simply shows no number */
      }
    };

    const fetchQuickStats = async () => {
      await fetchCount();
      await fetchHoliday();
      void fetchPickupCount();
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

    // Keep the Orders number live: any order being added, handed over, cancelled or deleted (here, on another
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
  const shownName = displayName || user?.email || "Administrator";
  const initial = (shownName[0] ?? "A").toUpperCase();

  const pillClass = `inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors sm:gap-2 sm:px-3 sm:text-xs ${
        holidayMode
          ? "border-rose-500/25 bg-rose-500/10 text-rose-400 hover:bg-rose-500/15"
          : "border-emerald-500/25 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/15"
      }`;
  const pillInner = (
    <>
      <span className="relative flex h-2 w-2">
        {!holidayMode && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500/60" />
        )}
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
      <div className="admin-theme flex min-h-[100dvh] overflow-x-clip bg-background text-foreground">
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
          className={`fixed inset-y-0 left-0 z-50 flex w-[17rem] max-w-[85vw] flex-col bg-[#282345] text-white transition-[transform,width] duration-300 ease-out lg:sticky lg:top-0 lg:h-[100dvh] lg:shrink-0 lg:translate-x-0 ${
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
          <div className="relative flex h-20 items-center justify-between px-5">
            <div className="flex items-center gap-3">
              <img src={logoIcon} alt="" className="h-9 w-9 object-contain transition-transform duration-500 hover:rotate-[360deg] hover:scale-110" />
              <div className={`flex flex-col leading-none ${c ? "lg:hidden" : ""}`}>
                <img src={logoText} alt="Mithara" className="h-3.5 w-auto object-contain" />
                <span className="mt-1.5 text-[10px] font-medium uppercase tracking-[0.24em] text-white/50">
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
          <nav className="relative flex-1 space-y-6 overflow-x-hidden overflow-y-auto px-3 py-4">
            {navGroups.map((group) => (
              <div key={group.title}>
                <p
                  className={`mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40 ${
                    c ? "lg:hidden" : ""
                  }`}
                >
                  {group.title}
                </p>
                {c && <div className="mx-3 mb-3 hidden h-px bg-white/10 lg:block" aria-hidden />}
                <div className="space-y-1">
                  {group.items.map((item) => {
                    const kids = item.children ?? [];
                    const hasKids = kids.length > 1;
                    const kidOnPage = (k: NavChild) => currentPath === k.href || currentPath.startsWith(k.href + "/");
                    const ownPage = currentPath === item.href || currentPath.startsWith(item.href + "/");
                    const open = hasKids && !!openMap[item.href];
                    const defaultTab = kids.find((k) => k.isDefault)?.tab;
                    const shownTab = currentTab ?? defaultTab;
                    const kidActive = (k: NavChild) => kidOnPage(k) && (k.tab === undefined || k.tab === shownTab);
                    const hasActiveKid = hasKids && kids.some(kidActive);
                    // Own page without a highlighted sub-line (e.g. a single-line item), or a closed item that holds the open page.
                    const highlight = (ownPage && !hasActiveKid) || (hasActiveKid && !open);
                    const Icon = item.icon;
                    const subId = `nav-sub-${item.href.replace(/\W+/g, "-")}`;
                    const countFor = (k: NavChild) =>
                      k.count === "received"
                        ? newOrdersCount
                        : k.count === "ready"
                          ? readyCount
                          : k.count === "awaiting"
                            ? awaitingCount
                            : k.count === "d_coming"
                              ? deliveryCounts.coming
                              : k.count === "d_ready"
                                ? deliveryCounts.ready
                                : k.count === "d_road"
                                  ? deliveryCounts.road
                                  : k.count === "d_pickups"
                                    ? deliveryCounts.pickups
                                    : 0;
                    return (
                      <div key={item.href}>
                        <div className="relative">
                          <Link
                            to={item.href}
                            onClick={() => setMobileOpen(false)}
                            title={c ? item.label : undefined}
                            aria-label={item.label}
                            className={`group relative flex items-center justify-between overflow-hidden rounded-xl py-2.5 pl-[17px] text-sm font-medium transition-colors duration-200 ${
                              hasKids ? "pr-11" : "pr-3"
                            } ${
                              highlight
                                ? "bg-white/10 text-white"
                                : open || hasActiveKid
                                  ? "text-white"
                                  : "text-white/65 hover:bg-white/5 hover:text-white"
                            }`}
                          >
                            {(highlight || hasActiveKid) && (
                              <span className="adm-fill absolute top-2 bottom-2 -left-3 w-1 rounded-r-full bg-[#d39c54] shadow-[0_0_12px_2px_rgba(211,156,84,.7)]" />
                            )}
                            <span className="flex items-center gap-3">
                              <Icon
                                className={`h-[18px] w-[18px] shrink-0 transition-colors duration-200 ${
                                  highlight || open || hasActiveKid ? "text-[#ebb976]" : "text-white/50 group-hover:text-[#ebb976]"
                                }`}
                              />
                              <span className={`whitespace-nowrap ${c ? "lg:hidden" : ""}`}>{item.label}</span>
                            </span>
                            {/* No number on the Orders line itself: a bare number there does not say what it counts.
                                The counts sit on the lines inside the menu (Received, Ready), and new orders also
                                arrive as the pop-up with sound. */}
                            {/* Narrow icon-only sidebar: no sub-menu there, so keep the dot. */}
                            {item.href === "/admin/orders" && newOrdersCount > 0 && c && (
                              <span className="absolute top-1.5 right-2 hidden h-2.5 w-2.5 rounded-full bg-[#d39c54] ring-2 ring-[#282345] lg:block" />
                            )}
                          </Link>

                          {hasKids && (
                            <button
                              type="button"
                              onClick={() => toggleOpen(item.href)}
                              aria-label={`${open ? "Close" : "Open"} ${item.label} menu`}
                              aria-expanded={open}
                              aria-controls={subId}
                              className={`absolute top-1/2 right-1.5 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-white/50 transition-colors hover:bg-white/10 hover:text-white ${
                                c ? "lg:hidden" : ""
                              }`}
                            >
                              <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
                            </button>
                          )}

                        </div>

                        {hasKids && (
                          <div
                            id={subId}
                            inert={!open}
                            className={`grid transition-[grid-template-rows] duration-200 ease-out ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"} ${
                              c ? "lg:hidden" : ""
                            }`}
                          >
                            <div className="overflow-hidden">
                              <div className="mt-1 mb-1 ml-[26px] space-y-0.5 border-l border-white/10 pl-2">
                                {kids.map((k) => {
                                  const n = countFor(k);
                                  const on = kidActive(k);
                                  if (k.hideIfEmpty && n === 0 && !on) return null;
                                  return (
                                    <Link
                                      key={`${k.href}:${k.tab ?? ""}`}
                                      to={k.href}
                                      search={(k.tab ? { tab: k.tab } : undefined) as never}
                                      onClick={() => setMobileOpen(false)}
                                      aria-current={on ? "page" : undefined}
                                      className={`flex items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-[13px] transition-colors duration-200 ${
                                        on ? "bg-white/10 font-semibold text-white" : "text-white/60 hover:bg-white/5 hover:text-white"
                                      }`}
                                    >
                                      <span className="truncate">{k.label}</span>
                                      {k.count && n > 0 && (
                                        <span
                                          className={`flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold ${
                                            k.count === "ready" || k.count === "d_ready" ? "bg-[#059669] text-white" : "bg-[#d39c54] text-[#1c1733]"
                                          }`}
                                        >
                                          {n}
                                        </span>
                                      )}
                                    </Link>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          {/* User */}
          <div className={`relative border-t border-white/10 p-4 ${c ? "lg:p-3" : ""}`}>
            <div className={`flex items-center gap-3 rounded-xl bg-white/5 p-2.5 ${c ? "lg:flex-col lg:gap-2" : ""}`}>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-gold text-sm font-bold text-[#1c1733] ring-2 ring-transparent transition-all duration-300 hover:scale-110 hover:ring-[#ebb976]/50">
                {initial}
              </div>
              <div className={`min-w-0 flex-1 ${c ? "lg:hidden" : ""}`}>
                <p className="truncate text-xs font-semibold text-white">
                  {shownName}
                </p>
                <p className="text-[10px] uppercase tracking-wider text-[#ebb976]/80">{roleSummary(roles)}</p>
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

        {mobileOpen && (
          <div
            className="fixed inset-0 z-40 bg-[#1c1733]/60 backdrop-blur-sm lg:hidden"
            onClick={() => setMobileOpen(false)}
          />
        )}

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
                className="group inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground shadow-sm transition-all hover:-translate-y-0.5 hover:border-[#d39c54] hover:text-[#a8691d] hover:shadow-md"
              >
                <ExternalLink className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                Storefront
              </Link>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1400px] flex-1 p-3 pt-[calc(4rem+env(safe-area-inset-top)+0.75rem)] sm:p-4 sm:pt-[calc(4rem+env(safe-area-inset-top)+1rem)] lg:p-8 lg:pt-8">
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
