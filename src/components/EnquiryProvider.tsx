import * as React from "react";
import {
  DEFAULT_FORM,
  MAX_ITEM_NOTE,
  MAX_LINES,
  MAX_QTY,
  clampQty,
  estimateTotal,
  loadStored,
  makeKey,
  saveStored,
  type EnquiryForm,
  type EnquiryLine,
} from "../lib/enquiry";
import { isStoreClosed, useStoreSettings } from "../lib/settings";
import { stockRuleFor, useStockVersion } from "../lib/stockLimits";
import { toast } from "sonner";

type AddInput = {
  category: string;
  name: string;
  /** Stable id of the pack option ("6pc", "std"…), used to build the line key. */
  variantId: string;
  /** Human label of the pack option ("6 pc") or "". */
  variant: string;
  unitPrice: number | null;
};

type EnquiryContextValue = {
  lines: EnquiryLine[];
  totalQty: number;
  estimate: number;
  hasUnpriced: boolean;
  hydrated: boolean;
  /** True while the shop is closed for orders (holiday mode, or outside the order window). */
  storeClosed: boolean;
  /** Why it is closed, ready to show the customer. Empty when open. */
  storeClosedReason: string;

  open: boolean;
  setOpen: (open: boolean) => void;

  getQty: (key: string) => number;
  /** Most of this line the customer can have: today's stock for the item, less what its other pack sizes already take. */
  getMaxQty: (key: string, name: string) => number;
  /** Tells the customer why they cannot add more of this item. */
  notifyStockLimit: (name: string, variantId: string, variantLabel?: string) => void;
  addLine: (input: AddInput) => void;
  setQty: (key: string, qty: number) => void;
  setNote: (key: string, note: string) => void;
  removeLine: (key: string) => void;
  clearAll: () => void;

  form: EnquiryForm;
  updateForm: (patch: Partial<EnquiryForm>) => void;
};

const EnquiryContext = React.createContext<EnquiryContextValue | null>(null);

export function useEnquiry(): EnquiryContextValue {
  const ctx = React.useContext(EnquiryContext);
  if (!ctx) throw new Error("useEnquiry must be used inside <EnquiryProvider>");
  return ctx;
}

/** The pack-size id is the last part of a cart line's key (category|name|variantId). */
const variantIdOfKey = (key: string) => key.split("|")[2] ?? "std";

export function EnquiryProvider({ children }: { children: React.ReactNode }) {
  // Server and first client render are always empty, so hydration can never mismatch.
  const [lines, setLines] = React.useState<EnquiryLine[]>([]);
  const [form, setForm] = React.useState<EnquiryForm>(DEFAULT_FORM);
  const [hydrated, setHydrated] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [announcement, setAnnouncement] = React.useState("");

  // Live "is the shop closed?" status. Settings update on their own (see useStoreSettings); the clock
  // tick re-evaluates the cutoff time, which changes without any settings change.
  const settings = useStoreSettings();
  const [clock, setClock] = React.useState(0);
  React.useEffect(() => {
    const t = window.setInterval(() => setClock((c) => c + 1), 15000);
    return () => window.clearInterval(t);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const store = React.useMemo(() => isStoreClosed(settings), [settings, clock]);
  // Always-fresh copy for the add / quantity handlers, so they judge the moment of the tap.
  const settingsRef = React.useRef(settings);
  settingsRef.current = settings;

  // Load once after mount.
  React.useEffect(() => {
    const stored = loadStored();
    if (stored) {
      setLines(stored.lines);
    }
    setHydrated(true);
  }, []);

  // Save after every change, but never before the initial load (that would wipe a saved list).
  React.useEffect(() => {
    if (!hydrated) return;
    saveStored({ lines });
  }, [hydrated, lines]);

  const announce = React.useCallback((msg: string) => {
    // Toggle a trailing space so identical consecutive messages are still announced.
    setAnnouncement((prev) => (prev === msg ? msg + "\u00a0" : msg));
  }, []);

  /** True (and tells the customer why) when the shop is closed right now. Judges the moment of the tap. */
  const refuseIfClosed = React.useCallback((): boolean => {
    const live = isStoreClosed(settingsRef.current);
    if (!live.closed) return false;
    const msg = live.reason || "We are closed right now and not accepting orders.";
    toast.error(msg, { id: "store-closed" });
    announce(msg);
    return true;
  }, [announce]);

  // Latest list for announcements only. State updates below stay purely functional.
  const linesRef = React.useRef(lines);
  linesRef.current = lines;

  // Today's stock can change while the page is open (the menu refreshes by itself), so cart limits follow it.
  const stockVersion = useStockVersion();

  /**
   * Most of line `key` allowed by today's stock. Each pack size has its own stock. Only an old item with no sizes saved
   * has one number for the whole item, and then its sizes are added together.
   */
  const capFor = React.useCallback((list: EnquiryLine[], name: string, key: string): number => {
    const rule = stockRuleFor(name, variantIdOfKey(key));
    if (rule.left === null) return MAX_QTY;
    const others = rule.shared
      ? list.filter((l) => l.name === name && l.key !== key).reduce((sum, l) => sum + l.qty, 0)
      : 0;
    return Math.max(0, Math.min(MAX_QTY, rule.left - others));
  }, []);

  const notifyStockLimit = React.useCallback(
    (name: string, variantId: string, variantLabel?: string) => {
      const left = stockRuleFor(name, variantId).left;
      const what = variantLabel ? `${name} (${variantLabel})` : name;
      const msg = left !== null && left > 0 ? `Only ${left} of ${what} available today.` : `${what} is sold out for today.`;
      toast.error(msg, { id: `stock-${name}|${variantId}` });
      announce(msg);
    },
    [announce],
  );

  // A cart saved earlier (or stock that just dropped) can hold more than is left. Trim it to what is available and say
  // so, instead of letting the customer find out when they place the order. Items that are fully sold out are not
  // removed here (the cart marks them), so a late-loading or stale number can never empty a cart by itself.
  React.useEffect(() => {
    if (!hydrated) return;
    const list = linesRef.current;
    // Lines that share a limit: one size on its own, or (old items) all sizes of the item together.
    const bucketOf = (l: EnquiryLine) => {
      const rule = stockRuleFor(l.name, l.variantId);
      return { id: rule.shared ? l.name : `${l.name}|${l.variantId}`, left: rule.left };
    };
    const buckets = Array.from(new Set(list.map((l) => bucketOf(l).id)));
    let next = list;
    const told: string[] = [];
    for (const id of buckets) {
      const members = next.filter((l) => bucketOf(l).id === id);
      const left = members.length > 0 ? bucketOf(members[0]).left : null;
      if (left === null || left <= 0) continue;
      let excess = members.reduce((sum, l) => sum + l.qty, 0) - left;
      if (excess <= 0) continue;
      const first = members[0];
      told.push(`${first.name}${first.variant && !stockRuleFor(first.name, first.variantId).shared ? ` (${first.variant})` : ""} (${left} left)`);
      // Take the excess off the most recently added lines first.
      const reduced = [...next].reverse().map((l) => {
        if (bucketOf(l).id !== id || excess <= 0) return l;
        const cut = Math.min(excess, l.qty);
        excess -= cut;
        return { ...l, qty: l.qty - cut };
      });
      next = reduced.reverse().filter((l) => l.qty > 0);
    }
    if (told.length > 0) {
      setLines(next);
      toast.info(`Your cart was updated to match today's stock: ${told.join(", ")}.`, { id: "stock-trim" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, stockVersion]);

  const addLine = React.useCallback(
    (input: AddInput) => {
      if (refuseIfClosed()) return;
      const key = makeKey(input.category, input.name, input.variantId);
      const current = linesRef.current;
      const existing = current.find((l) => l.key === key);

      // Stock: never let the cart hold more than is available today.
      if (capFor(current, input.name, key) < (existing?.qty ?? 0) + 1) {
        notifyStockLimit(input.name, input.variantId, input.variant);
        return;
      }

      if (!existing && current.length >= MAX_LINES) {
        announce("Your enquiry list is full. Please send it first or remove an item.");
        return;
      }

      setLines((prev) => {
        const found = prev.find((l) => l.key === key);
        const cap = capFor(prev, input.name, key);
        if (found) {
          return prev.map((l) => (l.key === key ? { ...l, qty: Math.min(MAX_QTY, cap, l.qty + 1) } : l));
        }
        if (prev.length >= MAX_LINES || cap < 1) return prev;
        return [
          ...prev,
          {
            key,
            category: input.category,
            name: input.name,
            variantId: input.variantId,
            variant: input.variant,
            unitPrice: input.unitPrice,
            qty: 1,
            note: "",
          },
        ];
      });

      announce(
        existing
          ? `${input.name} quantity ${Math.min(MAX_QTY, existing.qty + 1)}`
          : `Added ${input.name} to your enquiry list`,
      );
    },
    [announce, refuseIfClosed, capFor, notifyStockLimit],
  );

  const setQty = React.useCallback(
    (key: string, qty: number) => {
      // While closed the customer may still lower quantities or remove items, but not add more.
      const existing = linesRef.current.find((l) => l.key === key);
      if (existing && qty > existing.qty && refuseIfClosed()) return;
      // The line may have been added a moment ago and not be in the list yet, so the name can come from the key.
      const name = existing?.name ?? key.split("|")[1] ?? "";
      if (qty > (existing?.qty ?? 0) && capFor(linesRef.current, name, key) < qty) notifyStockLimit(name, variantIdOfKey(key), existing?.variant);
      setLines((prev) => {
        if (qty < 1) return prev.filter((l) => l.key !== key);
        const cap = capFor(prev, name, key);
        return prev.map((l) => {
          if (l.key !== key) return l;
          const target = clampQty(qty);
          // Going up stops at today's stock; going down is always allowed, even if the stock has dropped below the line.
          return { ...l, qty: target > l.qty ? Math.min(target, Math.max(l.qty, cap)) : target };
        });
      });
    },
    [refuseIfClosed, capFor, notifyStockLimit],
  );

  const setNote = React.useCallback((key: string, note: string) => {
    const value = note.replace(/[\r\n]+/g, " ").slice(0, MAX_ITEM_NOTE);
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, note: value } : l)));
  }, []);

  const removeLine = React.useCallback(
    (key: string) => {
      setLines((prev) => prev.filter((l) => l.key !== key));
      announce("Item removed from your enquiry list");
    },
    [announce],
  );

  const clearAll = React.useCallback(() => {
    setLines([]);
    announce("Enquiry list cleared");
  }, [announce]);

  const updateForm = React.useCallback((patch: Partial<EnquiryForm>) => {
    setForm((f) => ({ ...f, ...patch }));
  }, []);

  const value = React.useMemo<EnquiryContextValue>(() => {
    const { total, hasUnpriced } = estimateTotal(lines);
    const qtyByKey = new Map(lines.map((l) => [l.key, l.qty]));
    return {
      lines,
      totalQty: lines.reduce((s, l) => s + l.qty, 0),
      estimate: total,
      hasUnpriced,
      hydrated,
      storeClosed: store.closed,
      storeClosedReason: store.reason,
      open,
      setOpen,
      getQty: (key) => qtyByKey.get(key) ?? 0,
      getMaxQty: (key, name) => capFor(lines, name, key),
      notifyStockLimit,
      addLine,
      setQty,
      setNote,
      removeLine,
      clearAll,
      form,
      updateForm,
    };
  }, [lines, hydrated, store.closed, store.reason, open, form, addLine, setQty, setNote, removeLine, clearAll, updateForm, capFor, notifyStockLimit, stockVersion]);

  return (
    <EnquiryContext.Provider value={value}>
      {children}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </EnquiryContext.Provider>
  );
}
