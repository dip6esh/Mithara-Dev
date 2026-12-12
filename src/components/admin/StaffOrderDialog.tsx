import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronDown, Loader2, Minus, Plus, Search, ShoppingBag, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { ModalBackdrop } from "../ModalBackdrop";
import { ConfirmDialog } from "./ConfirmDialog";
import { MODAL_LABEL, ModalHeader, StatusChip, btn } from "./ui";
import { formatINR } from "../../lib/enquiry";
import { fetchStoreSettings, type StoreSettings } from "../../lib/settings";
import { formatPrepTime } from "../../lib/kitchen";
import { PrepTimePicker } from "./PrepTimePicker";
import {
  createStaffOrder,
  fetchStaffMenu,
  findCustomers,
  previewStaffTotals,
  type DiscountKind,
  type FoundCustomer,
  type SavedAddress,
  type StaffMenuItem,
  type StaffOrderResult,
} from "../../lib/staffOrders";

type CartLine = {
  key: string;
  itemKey: string;
  category: string;
  name: string;
  variantId: string;
  variantLabel: string;
  /** Portions of this size left today when the line was added (null = no daily limit). */
  left: number | null;
  price: number;
  qty: number;
  note: string;
};

const DISCOUNT_REASONS = ["Regular customer", "Complaint / make-good", "Staff meal", "Special offer"];

const pill = (on: boolean) =>
  `shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
    on ? "border-[#282345] bg-[#282345] text-white" : "border-border bg-card text-foreground hover:bg-secondary"
  }`;

const fieldCls =
  "h-11 w-full rounded-xl border border-border bg-card px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-[#282345] focus:outline-none focus:ring-4 focus:ring-[#282345]/10";

function Choice<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { v: T; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-2" role="group">
      {options.map((o) => (
        <button key={o.v} type="button" onClick={() => onChange(o.v)} className={pill(value === o.v)} aria-pressed={value === o.v}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A row of 2-3 equal buttons joined together: one is always the chosen one. */
function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { v: T; label: string }[] }) {
  return (
    <div className="grid auto-cols-fr grid-flow-col rounded-full border border-border bg-secondary/60 p-0.5" role="group">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          onClick={() => onChange(o.v)}
          aria-pressed={value === o.v}
          className={`rounded-full px-2.5 py-1.5 text-[13px] font-medium transition-colors ${value === o.v ? "bg-[#282345] text-white" : "text-foreground hover:bg-card"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Small item photo. A neutral tile with the first letter shows when there is no photo or it fails to load. */
function Thumb({ src, name }: { src: string | null; name: string }) {
  const [bad, setBad] = useState(false);
  if (!src || bad) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-secondary text-lg font-semibold text-muted-foreground" aria-hidden="true">
        {name.trim().charAt(0).toUpperCase()}
      </div>
    );
  }
  return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} className="h-full w-full object-cover" />;
}

/** One item on the menu grid. One tap adds it; an item with several sizes opens a small size list on the tile. */
function MenuTile({
  item,
  qty,
  pickerOpen,
  onTap,
  onPick,
  onClosePicker,
}: {
  item: StaffMenuItem;
  qty: number;
  pickerOpen: boolean;
  onTap: () => void;
  onPick: (v: StaffMenuItem["variants"][number]) => void;
  onClosePicker: () => void;
}) {
  const open = item.variants.filter((v) => v.available);
  const prices = (open.length ? open : item.variants).map((v) => v.price);
  const from = Math.min(...prices);
  const several = item.variants.length > 1;
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onTap}
        disabled={item.soldOut}
        aria-label={`Add ${item.name}`}
        className="flex w-full flex-col overflow-hidden rounded-xl border border-border bg-card text-left transition-colors hover:border-[#282345] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border"
      >
        <span className="relative block aspect-[4/3] w-full overflow-hidden bg-secondary">
          <Thumb src={item.image} name={item.name} />
          {qty > 0 && (
            <span className="absolute right-1.5 top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#282345] px-1.5 text-[11px] font-semibold tabular-nums text-white">
              {qty}
            </span>
          )}
          {(item.soldOut || (item.left !== null && item.left <= 5)) && (
            <span className="absolute bottom-1.5 left-1.5">
              <StatusChip tone={item.soldOut ? "neutral" : "attention"}>{item.soldOut ? "Sold out" : `${item.left} left`}</StatusChip>
            </span>
          )}
        </span>
        <span className="block px-2.5 pb-2.5 pt-2">
          <span className="line-clamp-2 block min-h-[2.1rem] text-[13px] font-medium leading-snug text-foreground">{item.name}</span>
          <span className="mt-1 block text-[13px] tabular-nums text-muted-foreground">
            {several ? "from " : ""}
            <span className="font-semibold text-foreground">{formatINR(from)}</span>
          </span>
        </span>
      </button>

      {pickerOpen && (
        <div className="absolute inset-0 z-10 flex flex-col overflow-hidden rounded-xl border border-[#282345] bg-card shadow-lg">
          <div className="flex items-center justify-between gap-1 border-b border-border px-2.5 py-1.5">
            <span className="truncate text-xs font-semibold text-foreground">{item.name}</span>
            <button type="button" onClick={onClosePicker} aria-label="Close sizes" className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-1.5">
            {item.variants.map((v) => (
              <button
                key={v.variantId}
                type="button"
                disabled={!v.available || (v.left !== null && v.left <= 0)}
                onClick={() => onPick(v)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-border px-2 py-1.5 text-left text-xs transition-colors hover:border-[#282345] hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="min-w-0">
                  <span className="block truncate">{v.label || "Regular"}</span>
                  {v.available && v.left !== null && v.left <= 5 && (
                    <span className={`block text-[10px] font-medium ${v.left <= 0 ? "text-rose-500" : "text-muted-foreground"}`}>
                      {v.left <= 0 ? "Sold out" : `${v.left} left`}
                    </span>
                  )}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{formatINR(v.price)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Take an order for a phone or walk-in customer. A panel slides in from the right: the menu as small photo tiles on
 * the left (one tap adds an item), the cart and order details on the right with Save always in view.
 * On a phone the two halves are shown one at a time, with a bar at the bottom to open the cart.
 */
export function StaffOrderDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (r: StaffOrderResult) => void }) {
  const [menu, setMenu] = useState<StaffMenuItem[] | null>(null);
  const [menuError, setMenuError] = useState("");
  const [settings, setSettings] = useState<StoreSettings | null>(null);
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState("all");
  const [pickerKey, setPickerKey] = useState<string | null>(null);
  // Phones show the menu or the cart, one at a time.
  const [view, setView] = useState<"menu" | "cart">("menu");
  const [confirmClose, setConfirmClose] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const [source, setSource] = useState<"phone" | "walk_in">("phone");
  const [dtype, setDtype] = useState<"pickup" | "delivery">("pickup");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [found, setFound] = useState<FoundCustomer[]>([]);
  const [saved, setSaved] = useState<SavedAddress[]>([]);
  const [picked, setPicked] = useState<FoundCustomer | null>(null);
  const [flat, setFlat] = useState("");
  const [street, setStreet] = useState("");
  const [pincode, setPincode] = useState("");
  const [landmark, setLandmark] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [noteOpen, setNoteOpen] = useState<string | null>(null);
  const [orderNote, setOrderNote] = useState("");
  // One question about time: who decides how long it takes. "Kitchen" = the kitchen pop-up asks (as for website orders).
  const [prepMode, setPrepMode] = useState<"kitchen" | "now">("kitchen");
  const [prep, setPrep] = useState<number | null>(null);
  const [discOpen, setDiscOpen] = useState(false);
  const [discKind, setDiscKind] = useState<DiscountKind>("amount");
  const [discValue, setDiscValue] = useState("");
  const [discReason, setDiscReason] = useState("");
  const [waive, setWaive] = useState(false);
  const [pay, setPay] = useState<"later" | "cash" | "upi" | "unset">("later");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchStaffMenu()
      .then((m) => alive && setMenu(m))
      .catch((e: Error) => alive && setMenuError(e.message));
    void fetchStoreSettings().then((s) => alive && setSettings(s));
    return () => {
      alive = false;
    };
  }, []);

  // Look the customer up as the phone number is typed.
  useEffect(() => {
    if (picked) return;
    const q = phone.replace(/\D/g, "").length >= 4 ? phone : "";
    if (!q) {
      setFound([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => void findCustomers(q).then((r) => alive && setFound(r)), 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [phone, picked]);

  const categories = useMemo(() => [...new Set((menu ?? []).map((i) => i.category))], [menu]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (menu ?? []).filter((i) => (cat === "all" || i.category === cat) && (!q || i.name.toLowerCase().includes(q)));
  }, [menu, search, cat]);

  const subtotal = cart.reduce((n, l) => n + l.price * l.qty, 0);
  const discNum = Number(discValue) || 0;
  const totals = settings ? previewStaffTotals(subtotal, discKind, discNum, dtype, waive, settings) : null;
  const itemCount = cart.reduce((n, l) => n + l.qty, 0);
  // How many of each item are in the cart (all sizes together), for the number on its tile.
  const qtyByItem = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of cart) m.set(l.itemKey, (m.get(l.itemKey) ?? 0) + l.qty);
    return m;
  }, [cart]);

  const addLine = (item: StaffMenuItem, v: StaffMenuItem["variants"][number]) => {
    const key = `${item.key}::${v.variantId}`;
    const inCart = cart.find((l) => l.key === key)?.qty ?? 0;
    // Today's stock of this size: the order would be refused when it is saved, so stop here and say why.
    if (v.left !== null && inCart + 1 > v.left) {
      const what = `${item.name}${v.label ? ` (${v.label})` : ""}`;
      toast.error(v.left <= 0 ? `${what} is sold out for today.` : `Only ${v.left} of ${what} left today.`, { id: `stock-${key}` });
      return;
    }
    setCart((c) => {
      const i = c.findIndex((l) => l.key === key);
      if (i >= 0) return c.map((l, n) => (n === i ? { ...l, qty: l.qty + 1 } : l));
      return [...c, { key, itemKey: item.key, category: item.category, name: item.name, variantId: v.variantId, variantLabel: v.label, left: v.left, price: v.price, qty: 1, note: "" }];
    });
  };
  const setQty = (key: string, delta: number) => {
    const line = cart.find((l) => l.key === key);
    if (line && delta > 0 && line.left !== null && line.qty + delta > line.left) {
      toast.error(`Only ${line.left} of ${line.name}${line.variantLabel ? ` (${line.variantLabel})` : ""} left today.`, { id: `stock-${key}` });
      return;
    }
    setCart((c) => c.flatMap((l) => (l.key !== key ? [l] : l.qty + delta <= 0 ? [] : [{ ...l, qty: l.qty + delta }])));
  };

  // One tap adds an item with a single size; an item with several sizes opens its size list.
  const tapItem = (item: StaffMenuItem) => {
    if (item.soldOut) return;
    if (item.variants.length === 1) {
      const v = item.variants[0];
      if (v.available) addLine(item, v);
      return;
    }
    setPickerKey((k) => (k === item.key ? null : item.key));
  };

  const pickCustomer = (c: FoundCustomer) => {
    setPicked(c);
    setCustomerId(c.id);
    setName(c.name);
    setPhone(c.phone);
    setSaved(c.addresses);
    setFound([]);
    if (c.addresses[0]) applyAddress(c.addresses[0]);
  };
  function applyAddress(a: SavedAddress) {
    setFlat([a.flat, a.building].filter(Boolean).join(", "));
    setStreet([a.street, a.area, a.city].filter(Boolean).join(", "));
    setPincode(a.pincode);
    setLandmark(a.instructions);
  }
  const onPhoneChange = (v: string) => {
    setPhone(v);
    if (picked) {
      setPicked(null);
      setCustomerId(null);
      setSaved([]);
    }
  };

  // A walk-in is standing at the counter: pickup, and the staff must say how they are paying (no silent default).
  const changeSource = (v: "phone" | "walk_in") => {
    setSource(v);
    if (v === "walk_in") {
      setDtype("pickup");
      setPay("unset");
    } else if (pay === "unset") {
      setPay("later");
    }
  };

  const problem = (() => {
    if (cart.length === 0) return "Add at least one item.";
    if ((source === "phone" || dtype === "delivery") && (!name.trim() || !phone.trim())) return "Enter the customer’s name and phone number.";
    const phoneDigits = phone.replace(/\D/g, "").length;
    if (phone.trim() && (phoneDigits < 10 || phoneDigits > 13)) return "Enter a valid phone number (10 digits).";
    if (dtype === "delivery" && !flat.trim() && !street.trim()) return "Enter the delivery address.";
    if (pay === "unset") return "Choose how the customer is paying.";
    if (discNum > 0 && !discReason.trim()) return "Add a reason for the discount.";
    if (prepMode === "now" && prep === null) return "Pick how long it will take, or choose Kitchen decides.";
    return "";
  })();

  // Closing with items in the cart asks first, so a stray tap on the dimmed area never throws an order away.
  const requestClose = () => {
    if (busy) return;
    if (cart.length > 0) setConfirmClose(true);
    else onClose();
  };

  const submit = async () => {
    if (problem) {
      toast.error(problem);
      return;
    }
    setBusy(true);
    try {
      const r = await createStaffOrder({
        items: cart.map((l) => ({ category: l.category, name: l.name, variant_id: l.variantId, variant: l.variantLabel, qty: l.qty, note: l.note.trim() || undefined })),
        delivery_type: dtype,
        source,
        customer_name: name.trim(),
        customer_phone: phone.trim(),
        customer_id: customerId,
        address: dtype === "delivery" ? { flat: flat.trim(), street: street.trim(), pincode: pincode.trim(), instructions: landmark.trim() } : null,
        notes: orderNote.trim(),
        needed_by: null,
        prep_minutes: prepMode === "now" ? prep : null,
        discount_kind: discNum > 0 ? discKind : null,
        discount_value: discNum,
        discount_reason: discReason.trim(),
        waive_delivery: dtype === "delivery" && waive,
        pay_now: pay === "cash" || pay === "upi",
        paid_via: pay === "cash" || pay === "upi" ? pay : null,
      });
      const timeNote =
        prepMode === "now" && prep
          ? r.accepted
            ? `. Ready in about ${formatPrepTime(prep)}.`
            : ". The kitchen will set the time (run database update 038 to accept it here)."
          : "";
      toast.success(`Order ${r.order_number} created${r.paid ? " and marked paid" : ""}${timeNote}`);
      onCreated(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the order");
    } finally {
      setBusy(false);
    }
  };

  // A short line next to "More options" so staff can see something is set without opening it.
  const moreSummary = [
    prepMode === "now" && prep ? `Ready in ${formatPrepTime(prep)}` : "",
    discNum > 0 ? "Discount" : "",
    waive ? "No delivery fee" : "",
    orderNote.trim() ? "Note" : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const walkInPickup = source === "walk_in" && dtype === "pickup";
  const grandTotal = totals ? totals.total : subtotal;

  return (
    <>
      <ModalBackdrop onClose={requestClose} side="right">
        <div className="admin-theme animate-in slide-in-from-right relative flex h-full w-full max-w-[1120px] flex-col overflow-hidden border-l border-border bg-card text-foreground shadow-2xl duration-200">
          <ModalHeader
            icon={ShoppingBag}
            title="New order"
            subtitle="For phone and walk-in customers. Tap items to add them to the order."
            onClose={requestClose}
          />

          <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_400px]">
            {/* ───────── Menu ───────── */}
            <section className={`${view === "menu" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col lg:flex`}>
              <div className="space-y-2 border-b border-border px-5 py-3 sm:px-6">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the menu" className={`${fieldCls} pl-10`} />
                </div>
                {categories.length > 1 && (
                  <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
                    <button type="button" onClick={() => setCat("all")} className={pill(cat === "all")}>
                      All
                    </button>
                    {categories.map((c) => (
                      <button key={c} type="button" onClick={() => setCat(c)} className={`${pill(cat === c)} capitalize`}>
                        {c}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
                {menu === null && !menuError && <p className="py-10 text-center text-sm text-muted-foreground">Loading the menu…</p>}
                {menuError && <p className="py-10 text-center text-sm text-rose-700">{menuError}</p>}
                {menu && shown.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No items found.</p>}
                {menu && shown.length > 0 && (
                  <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 xl:grid-cols-5">
                    {shown.map((item) => (
                      <MenuTile
                        key={item.key}
                        item={item}
                        qty={qtyByItem.get(item.key) ?? 0}
                        pickerOpen={pickerKey === item.key}
                        onTap={() => tapItem(item)}
                        onPick={(v) => addLine(item, v)}
                        onClosePicker={() => setPickerKey(null)}
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* Phones: a bar to open the cart once something is added */}
              {cart.length > 0 && (
                <div className="border-t border-border bg-card px-5 py-3 lg:hidden">
                  <button type="button" onClick={() => setView("cart")} className={`${btn.primaryLg} w-full justify-between`}>
                    <span>
                      View order · {itemCount} item{itemCount === 1 ? "" : "s"}
                    </span>
                    <span className="tabular-nums">{formatINR(grandTotal)}</span>
                  </button>
                </div>
              )}
            </section>

            {/* ───────── Cart and order details ───────── */}
            <aside className={`${view === "cart" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col border-border bg-card lg:flex lg:border-l`}>
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
                <button type="button" onClick={() => setView("menu")} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground lg:hidden">
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back to the menu
                </button>

                <div className="space-y-2">
                  <Segmented
                    value={source}
                    onChange={changeSource}
                    options={[
                      { v: "phone", label: "Phone call" },
                      { v: "walk_in", label: "Walk-in" },
                    ]}
                  />
                  <Segmented
                    value={dtype}
                    onChange={setDtype}
                    options={[
                      { v: "pickup", label: "Customer picks up" },
                      { v: "delivery", label: "We deliver" },
                    ]}
                  />
                </div>

                {/* The order itself */}
                <div>
                  <h3 className={`mb-2 ${MODAL_LABEL}`}>
                    Order <span className="font-normal text-muted-foreground">({itemCount} item{itemCount === 1 ? "" : "s"})</span>
                  </h3>
                  {cart.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Tap an item on the menu to add it.</p>
                  ) : (
                    <ul className="divide-y divide-border rounded-xl border border-border">
                      {cart.map((l) => (
                        <li key={l.key} className="px-3 py-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-medium leading-snug text-foreground">
                                {l.name}
                                {l.variantLabel && <span className="text-muted-foreground"> · {l.variantLabel}</span>}
                              </p>
                              <button type="button" onClick={() => setNoteOpen(noteOpen === l.key ? null : l.key)} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
                                {l.note ? `Note: ${l.note}` : "+ add a note"}
                              </button>
                            </div>
                            <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{formatINR(l.price * l.qty)}</span>
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <button type="button" aria-label={`Fewer ${l.name}`} onClick={() => setQty(l.key, -1)} className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border hover:bg-secondary">
                              {l.qty === 1 ? <Trash2 className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
                            </button>
                            <span className="w-7 text-center text-sm font-semibold tabular-nums">{l.qty}</span>
                            <button type="button" aria-label={`More ${l.name}`} onClick={() => setQty(l.key, 1)} className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border hover:bg-secondary">
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <span className="ml-1 text-xs tabular-nums text-muted-foreground">{formatINR(l.price)} each</span>
                          </div>
                          {noteOpen === l.key && (
                            <input
                              autoFocus
                              value={l.note}
                              onChange={(e) => setCart((c) => c.map((x) => (x.key === l.key ? { ...x, note: e.target.value } : x)))}
                              placeholder="e.g. less sugar"
                              maxLength={120}
                              className={`${fieldCls} mt-2 h-9`}
                            />
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Customer */}
                <div>
                  <h3 className={`mb-2 ${MODAL_LABEL}`}>Customer</h3>
                  <div className="relative">
                    <input
                      value={phone}
                      onChange={(e) => onPhoneChange(e.target.value)}
                      inputMode="tel"
                      placeholder={walkInPickup ? "Phone number (optional)" : "Phone number"}
                      className={fieldCls}
                    />
                    {found.length > 0 && (
                      <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-border bg-card shadow-lg">
                        {found.map((c) => (
                          <li key={c.id ?? c.phone}>
                            <button type="button" onClick={() => pickCustomer(c)} className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-sm hover:bg-secondary">
                              <span className="min-w-0">
                                <span className="block truncate font-medium text-foreground">{c.name}</span>
                                <span className="block text-[11px] text-muted-foreground">{c.kind === "account" ? "Website customer" : "Ordered before"}</span>
                              </span>
                              <span className="shrink-0 text-xs text-muted-foreground">{c.phone}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder={walkInPickup ? "Name (optional)" : "Name"} className={`${fieldCls} mt-2`} />
                  {picked && (
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {customerId ? "Website customer. This order will show in their account." : "Returning customer. Name and address are filled in from their earlier orders."}
                      {dtype === "delivery" && saved.length > 1 ? " Tap another address below if they want it somewhere else." : ""}
                    </p>
                  )}
                </div>

                {dtype === "delivery" && (
                  <div>
                    <h3 className={`mb-2 ${MODAL_LABEL}`}>Delivery address</h3>
                    {saved.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {saved.map((a) => (
                          <button key={a.id} type="button" onClick={() => applyAddress(a)} className={pill(false)}>
                            {a.label || "Saved address"}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="space-y-2">
                      <input value={flat} onChange={(e) => setFlat(e.target.value)} placeholder="Flat / house number" className={fieldCls} />
                      <input value={street} onChange={(e) => setStreet(e.target.value)} placeholder="Street, area" className={fieldCls} />
                      <div className="grid grid-cols-2 gap-2">
                        <input value={pincode} onChange={(e) => setPincode(e.target.value)} inputMode="numeric" placeholder="Pincode" className={fieldCls} />
                        <input value={landmark} onChange={(e) => setLandmark(e.target.value)} placeholder="Landmark" className={fieldCls} />
                      </div>
                    </div>
                  </div>
                )}

                {/* Less-used things stay folded away */}
                <div className="rounded-xl border border-border">
                  <button type="button" onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen} className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left">
                    <span className="min-w-0">
                      <span className={MODAL_LABEL}>More options</span>
                      <span className="block truncate text-xs text-muted-foreground">{moreSummary || "Time, note, discount"}</span>
                    </span>
                    <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                  </button>

                  {moreOpen && (
                    <div className="space-y-5 border-t border-border px-3.5 py-4">
                      <div>
                        <h3 className={`mb-2 ${MODAL_LABEL}`}>How long will it take?</h3>
                        <Segmented
                          value={prepMode}
                          onChange={(v) => {
                            setPrepMode(v);
                            if (v === "kitchen") setPrep(null);
                          }}
                          options={[
                            { v: "kitchen", label: "Kitchen decides" },
                            { v: "now", label: "I’ll set it now" },
                          ]}
                        />
                        <p className="mt-1.5 text-xs text-muted-foreground">
                          {prepMode === "kitchen"
                            ? "The kitchen sets the time when the order pops up for them."
                            : "The order is accepted right away. The kitchen is only told to start, and is not asked for a time again."}
                        </p>
                        {prepMode === "now" && (
                          <div className="mt-2">
                            <PrepTimePicker value={prep} onChange={setPrep} compact />
                          </div>
                        )}
                      </div>

                      <div>
                        <h3 className={`mb-2 ${MODAL_LABEL}`}>Note for the whole order</h3>
                        <input value={orderNote} onChange={(e) => setOrderNote(e.target.value)} placeholder="Optional" maxLength={200} className={fieldCls} />
                      </div>

                      <div>
                        {!discOpen ? (
                          <button type="button" onClick={() => setDiscOpen(true)} className="text-sm font-medium text-foreground underline underline-offset-4">
                            + Add a discount
                          </button>
                        ) : (
                          <div className="rounded-xl border border-border p-3.5">
                            <div className="flex items-center justify-between">
                              <h3 className={MODAL_LABEL}>Discount</h3>
                              <button
                                type="button"
                                onClick={() => {
                                  setDiscOpen(false);
                                  setDiscValue("");
                                  setDiscReason("");
                                }}
                                className="text-xs text-muted-foreground hover:text-foreground"
                              >
                                Remove
                              </button>
                            </div>
                            <div className="mt-2 flex items-center gap-2">
                              <Choice
                                value={discKind}
                                onChange={setDiscKind}
                                options={[
                                  { v: "amount", label: "₹ off" },
                                  { v: "percent", label: "% off" },
                                ]}
                              />
                              <input
                                value={discValue}
                                onChange={(e) => setDiscValue(e.target.value.replace(/[^\d.]/g, ""))}
                                inputMode="decimal"
                                placeholder={discKind === "percent" ? "e.g. 10" : "e.g. 100"}
                                className={`${fieldCls} min-w-0 max-w-[7rem]`}
                              />
                            </div>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {DISCOUNT_REASONS.map((r) => (
                                <button key={r} type="button" onClick={() => setDiscReason(r)} className={pill(discReason === r)}>
                                  {r}
                                </button>
                              ))}
                            </div>
                            <input value={discReason} onChange={(e) => setDiscReason(e.target.value)} placeholder="Reason (required)" maxLength={80} className={`${fieldCls} mt-2`} />
                          </div>
                        )}
                        {dtype === "delivery" && (
                          <label className="mt-3 flex items-center gap-2 text-sm text-foreground">
                            <input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} className="h-4 w-4 accent-[#282345]" />
                            No delivery fee for this order
                          </label>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Payment, total and Save stay in view while the cart scrolls */}
              <div className="space-y-3 border-t border-border bg-card px-5 py-3.5">
                <div>
                  <h3 className={`mb-1.5 ${MODAL_LABEL}`}>Payment</h3>
                  <Segmented
                    value={pay}
                    onChange={setPay}
                    options={[
                      { v: "later", label: dtype === "pickup" ? "Pay at pickup" : "Cash on delivery" },
                      { v: "cash", label: "Paid · Cash" },
                      { v: "upi", label: "Paid · UPI" },
                    ]}
                  />
                </div>

                {totals && cart.length > 0 && (
                  <dl className="space-y-0.5 text-sm">
                    <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      <dt>Items</dt>
                      <dd className="tabular-nums">{formatINR(subtotal)}</dd>
                      {totals.discount > 0 && (
                        <>
                          <dt>· Discount</dt>
                          <dd className="tabular-nums">− {formatINR(totals.discount)}</dd>
                        </>
                      )}
                      {dtype === "delivery" && (
                        <>
                          <dt>· Delivery</dt>
                          <dd className="tabular-nums">{totals.deliveryFee ? formatINR(totals.deliveryFee) : "Free"}</dd>
                        </>
                      )}
                      {totals.tax.tax > 0 && (
                        <>
                          <dt>
                            · {totals.tax.label}
                            {totals.tax.inclusive ? " (incl.)" : ""}
                          </dt>
                          <dd className="tabular-nums">{formatINR(totals.tax.tax)}</dd>
                        </>
                      )}
                    </div>
                    <div className="flex items-baseline justify-between gap-2 text-foreground">
                      <dt className="font-semibold">Total</dt>
                      <dd className="text-xl font-bold tabular-nums">{formatINR(totals.total)}</dd>
                    </div>
                    {dtype === "delivery" && !waive && settings && settings.free_delivery_above > 0 && subtotal < settings.free_delivery_above && totals.deliveryFee > 0 && (
                      <div className="text-xs text-muted-foreground">Add {formatINR(settings.free_delivery_above - subtotal)} more for free delivery.</div>
                    )}
                  </dl>
                )}

                {cart.length > 0 && problem && <p className="text-xs text-muted-foreground">{problem}</p>}

                <div className="flex gap-2">
                  <button type="button" onClick={requestClose} disabled={busy} className={btn.secondary}>
                    Cancel
                  </button>
                  <button type="button" onClick={() => void submit()} disabled={busy || !!problem} className={`${btn.primary} flex-1`} title={problem || undefined}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : pay === "cash" || pay === "upi" ? "Save order and mark paid" : "Save order"}
                  </button>
                </div>
              </div>
            </aside>
          </div>
        </div>
      </ModalBackdrop>

      {confirmClose && (
        <ConfirmDialog
          title="Discard this order?"
          intro="The items you added have not been saved."
          confirmLabel="Discard order"
          cancelLabel="Keep editing"
          tone="danger"
          onConfirm={onClose}
          onClose={() => setConfirmClose(false)}
        />
      )}
    </>
  );
}
