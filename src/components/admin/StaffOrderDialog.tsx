import { useEffect, useMemo, useState } from "react";
import { Loader2, Minus, Plus, Search, ShoppingBag, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ModalBackdrop } from "../ModalBackdrop";
import { MODAL_BODY, MODAL_CARD, MODAL_LABEL, ModalHeader, StatusChip, btn } from "./ui";
import { formatINR } from "../../lib/enquiry";
import { fetchStoreSettings, type StoreSettings } from "../../lib/settings";
import type { CustomerAddress } from "../../lib/types";
import {
  createStaffOrder,
  fetchStaffMenu,
  findCustomers,
  previewStaffTotals,
  type DiscountKind,
  type FoundCustomer,
  type StaffMenuItem,
  type StaffOrderResult,
} from "../../lib/staffOrders";

type CartLine = {
  key: string;
  category: string;
  name: string;
  variantId: string;
  variantLabel: string;
  price: number;
  qty: number;
  note: string;
};

const DISCOUNT_REASONS = ["Regular customer", "Complaint / make-good", "Staff meal", "Special offer"];
const NEEDED_QUICK = [
  { label: "As soon as possible", minutes: 0 },
  { label: "In 30 min", minutes: 30 },
  { label: "In 1 hour", minutes: 60 },
];

const pill = (on: boolean) =>
  `rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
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

/** Take an order for a phone or walk-in customer: tap items from the menu, say how it is paid, save. */
export function StaffOrderDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (r: StaffOrderResult) => void }) {
  const [menu, setMenu] = useState<StaffMenuItem[] | null>(null);
  const [menuError, setMenuError] = useState("");
  const [settings, setSettings] = useState<StoreSettings | null>(null);
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState("all");

  const [source, setSource] = useState<"phone" | "walk_in">("phone");
  const [dtype, setDtype] = useState<"pickup" | "delivery">("pickup");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [found, setFound] = useState<FoundCustomer[]>([]);
  const [saved, setSaved] = useState<CustomerAddress[]>([]);
  const [flat, setFlat] = useState("");
  const [street, setStreet] = useState("");
  const [pincode, setPincode] = useState("");
  const [landmark, setLandmark] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [noteOpen, setNoteOpen] = useState<string | null>(null);
  const [orderNote, setOrderNote] = useState("");
  const [neededMode, setNeededMode] = useState<"none" | "quick" | "time">("none");
  const [neededMinutes, setNeededMinutes] = useState(0);
  const [neededTime, setNeededTime] = useState("");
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
    if (customerId) return;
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
  }, [phone, customerId]);

  const categories = useMemo(() => [...new Set((menu ?? []).map((i) => i.category))], [menu]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (menu ?? []).filter((i) => (cat === "all" || i.category === cat) && (!q || i.name.toLowerCase().includes(q)));
  }, [menu, search, cat]);

  const subtotal = cart.reduce((n, l) => n + l.price * l.qty, 0);
  const discNum = Number(discValue) || 0;
  const totals = settings ? previewStaffTotals(subtotal, discKind, discNum, dtype, waive, settings) : null;
  const itemCount = cart.reduce((n, l) => n + l.qty, 0);

  const addLine = (item: StaffMenuItem, v: StaffMenuItem["variants"][number]) => {
    const key = `${item.key}::${v.variantId}`;
    setCart((c) => {
      const i = c.findIndex((l) => l.key === key);
      if (i >= 0) return c.map((l, n) => (n === i ? { ...l, qty: l.qty + 1 } : l));
      return [...c, { key, category: item.category, name: item.name, variantId: v.variantId, variantLabel: v.label, price: v.price, qty: 1, note: "" }];
    });
  };
  const setQty = (key: string, delta: number) =>
    setCart((c) => c.flatMap((l) => (l.key !== key ? [l] : l.qty + delta <= 0 ? [] : [{ ...l, qty: l.qty + delta }])));

  const pickCustomer = (c: FoundCustomer) => {
    setCustomerId(c.id);
    setName(c.name);
    setPhone(c.phone);
    setSaved(c.addresses);
    setFound([]);
    if (c.addresses[0]) applyAddress(c.addresses[0]);
  };
  function applyAddress(a: CustomerAddress) {
    setFlat([a.flat, a.building].filter(Boolean).join(", "));
    setStreet([a.street, a.area, a.city].filter(Boolean).join(", "));
    setPincode(a.pincode ?? "");
    setLandmark(a.instructions ?? "");
  }
  const onPhoneChange = (v: string) => {
    setPhone(v);
    if (customerId) {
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

  const neededIso = (): string | null => {
    if (neededMode === "quick") return new Date(Date.now() + neededMinutes * 60_000).toISOString();
    if (neededMode === "time" && neededTime) {
      const [h, m] = neededTime.split(":").map(Number);
      const d = new Date();
      d.setHours(h, m, 0, 0);
      return d.toISOString();
    }
    return null;
  };

  const problem = (() => {
    if (cart.length === 0) return "Add at least one item.";
    if ((source === "phone" || dtype === "delivery") && (!name.trim() || !phone.trim())) return "Enter the customer’s name and phone number.";
    const phoneDigits = phone.replace(/\D/g, "").length;
    if (phone.trim() && (phoneDigits < 10 || phoneDigits > 13)) return "Enter a valid phone number (10 digits).";
    if (dtype === "delivery" && !flat.trim() && !street.trim()) return "Enter the delivery address.";
    if (pay === "unset") return "Choose how the customer is paying.";
    if (discNum > 0 && !discReason.trim()) return "Add a reason for the discount.";
    if (neededMode === "time" && !neededTime) return "Pick the time the order is needed.";
    return "";
  })();

  const submit = async () => {
    if (problem) {
      toast.error(problem);
      return;
    }
    const when = neededIso();
    if (neededMode === "time" && when && new Date(when).getTime() < Date.now() - 60_000) {
      toast.error("That time has already passed today.");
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
        needed_by: when,
        discount_kind: discNum > 0 ? discKind : null,
        discount_value: discNum,
        discount_reason: discReason.trim(),
        waive_delivery: dtype === "delivery" && waive,
        pay_now: pay === "cash" || pay === "upi",
        paid_via: pay === "cash" || pay === "upi" ? pay : null,
      });
      toast.success(`Order ${r.order_number} created${r.paid ? " and marked paid" : ""}`);
      onCreated(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the order");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalBackdrop onClose={onClose}>
      <div className={`${MODAL_CARD} max-w-4xl`}>
        <ModalHeader icon={ShoppingBag} title="New order" subtitle="For phone and walk-in customers. Pick items from the menu, then save." onClose={onClose} />

        <div className={`${MODAL_BODY} grid gap-6 lg:h-[68vh] lg:grid-cols-[1.05fr_1fr] lg:overflow-hidden`}>
          {/* ───────── Menu ───────── */}
          <section className="min-w-0 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
            <h3 className={`mb-2 ${MODAL_LABEL}`}>1. Pick the items</h3>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the menu" className={`${fieldCls} pl-10`} />
            </div>
            {categories.length > 1 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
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

            <div className="mt-3 max-h-[46vh] divide-y lg:max-h-none divide-border overflow-y-auto lg:overflow-visible rounded-xl border border-border">
              {menu === null && !menuError && <p className="px-4 py-6 text-center text-sm text-muted-foreground">Loading the menu…</p>}
              {menuError && <p className="px-4 py-6 text-center text-sm text-rose-700">{menuError}</p>}
              {menu && shown.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">No items found.</p>}
              {shown.map((item) => (
                <div key={item.key} className="px-3.5 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-foreground">{item.name}</p>
                    {item.soldOut ? (
                      <StatusChip tone="neutral">Sold out</StatusChip>
                    ) : item.left !== null && item.left <= 5 ? (
                      <StatusChip tone="attention">{item.left} left</StatusChip>
                    ) : null}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {item.variants.map((v) => (
                      <button
                        key={v.variantId}
                        type="button"
                        disabled={item.soldOut || !v.available}
                        onClick={() => addLine(item, v)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-sm text-foreground transition-colors hover:border-[#282345] hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        {v.label ? `${v.label} · ` : ""}
                        <span className="font-semibold tabular-nums">{formatINR(v.price)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* ───────── Order details ───────── */}
          <section className="min-w-0 space-y-5 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
            <div>
              <h3 className={`mb-2 ${MODAL_LABEL}`}>2. How is the order coming?</h3>
              <div className="space-y-2">
                <Choice
                  value={source}
                  onChange={changeSource}
                  options={[
                    { v: "phone", label: "Phone call" },
                    { v: "walk_in", label: "Walk-in at the store" },
                  ]}
                />
                <Choice
                  value={dtype}
                  onChange={setDtype}
                  options={[
                    { v: "pickup", label: "Customer picks up" },
                    { v: "delivery", label: "We deliver" },
                  ]}
                />
              </div>
            </div>

            <div>
              <h3 className={`mb-2 ${MODAL_LABEL}`}>3. Customer</h3>
              <div className="relative">
                <input
                  value={phone}
                  onChange={(e) => onPhoneChange(e.target.value)}
                  inputMode="tel"
                  placeholder={source === "walk_in" && dtype === "pickup" ? "Phone number (optional)" : "Phone number"}
                  className={fieldCls}
                />
                {found.length > 0 && (
                  <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-border bg-card shadow-lg">
                    {found.map((c) => (
                      <li key={c.id}>
                        <button type="button" onClick={() => pickCustomer(c)} className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-sm hover:bg-secondary">
                          <span className="font-medium text-foreground">{c.name}</span>
                          <span className="text-xs text-muted-foreground">{c.phone}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={source === "walk_in" && dtype === "pickup" ? "Name (optional)" : "Name"}
                className={`${fieldCls} mt-2`}
              />
              {customerId && <p className="mt-1.5 text-xs text-muted-foreground">Existing website customer. This order will show in their account.</p>}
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

            <div>
              <h3 className={`mb-2 ${MODAL_LABEL}`}>
                4. Order <span className="font-normal text-muted-foreground">({itemCount} item{itemCount === 1 ? "" : "s"})</span>
              </h3>
              {cart.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">Tap an item on the left to add it.</p>
              ) : (
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {cart.map((l) => (
                    <li key={l.key} className="px-3.5 py-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">
                            {l.name}
                            {l.variantLabel && <span className="text-muted-foreground"> · {l.variantLabel}</span>}
                          </p>
                          <button type="button" onClick={() => setNoteOpen(noteOpen === l.key ? null : l.key)} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
                            {l.note ? `Note: ${l.note}` : "+ add a note"}
                          </button>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button type="button" aria-label={`Fewer ${l.name}`} onClick={() => setQty(l.key, -1)} className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border hover:bg-secondary">
                            {l.qty === 1 ? <Trash2 className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
                          </button>
                          <span className="w-6 text-center text-sm font-semibold tabular-nums">{l.qty}</span>
                          <button type="button" aria-label={`More ${l.name}`} onClick={() => setQty(l.key, 1)} className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border hover:bg-secondary">
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-16 text-right text-sm font-semibold tabular-nums text-foreground">{formatINR(l.price * l.qty)}</span>
                        </div>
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

            <div>
              <h3 className={`mb-2 ${MODAL_LABEL}`}>5. {dtype === "delivery" ? "Deliver by" : "Ready by"} <span className="font-normal text-muted-foreground">(optional)</span></h3>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setNeededMode("none")} className={pill(neededMode === "none")}>
                  Not set
                </button>
                {NEEDED_QUICK.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    onClick={() => {
                      setNeededMode("quick");
                      setNeededMinutes(q.minutes);
                    }}
                    className={pill(neededMode === "quick" && neededMinutes === q.minutes)}
                  >
                    {q.label}
                  </button>
                ))}
                <button type="button" onClick={() => setNeededMode("time")} className={pill(neededMode === "time")}>
                  Pick a time
                </button>
              </div>
              {neededMode === "time" && <input type="time" value={neededTime} onChange={(e) => setNeededTime(e.target.value)} className={`${fieldCls} mt-2 max-w-[10rem]`} />}
              <input value={orderNote} onChange={(e) => setOrderNote(e.target.value)} placeholder="Note for the whole order (optional)" maxLength={200} className={`${fieldCls} mt-2`} />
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
                    <input value={discValue} onChange={(e) => setDiscValue(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder={discKind === "percent" ? "e.g. 10" : "e.g. 100"} className={`${fieldCls} max-w-[8rem]`} />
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

            <div>
              <h3 className={`mb-2 ${MODAL_LABEL}`}>6. Payment</h3>
              <Choice
                value={pay}
                onChange={setPay}
                options={[
                  { v: "later", label: dtype === "pickup" ? "Pay at pickup" : "Pay at the door" },
                  { v: "cash", label: "Paid now · Cash" },
                  { v: "upi", label: "Paid now · UPI" },
                ]}
              />
            </div>
          </section>
        </div>

        {/* ───────── Totals + save ───────── */}
        <div className="flex flex-col gap-3 border-t border-border bg-card px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <dl className="space-y-0.5 text-sm">
            {totals && cart.length > 0 && (
              <>
                <div className="flex gap-3 text-muted-foreground">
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
                      <dt>· {totals.tax.label}{totals.tax.inclusive ? " (incl.)" : ""}</dt>
                      <dd className="tabular-nums">{formatINR(totals.tax.tax)}</dd>
                    </>
                  )}
                </div>
                <div className="flex items-baseline gap-2 text-foreground">
                  <dt className="font-semibold">Total</dt>
                  <dd className="text-xl font-bold tabular-nums">{formatINR(totals.total)}</dd>
                </div>
                {dtype === "delivery" && !waive && settings && settings.free_delivery_above > 0 && subtotal < settings.free_delivery_above && totals.deliveryFee > 0 && (
                  <div className="text-xs text-muted-foreground">Add {formatINR(settings.free_delivery_above - subtotal)} more for free delivery.</div>
                )}
              </>
            )}
          </dl>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <button type="button" onClick={onClose} disabled={busy} className={btn.secondary}>
              Cancel
            </button>
            <button type="button" onClick={() => void submit()} disabled={busy || !!problem} className={btn.primary} title={problem || undefined}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : pay === "cash" || pay === "upi" ? "Save order and mark paid" : "Save order"}
            </button>
          </div>
        </div>
      </div>
    </ModalBackdrop>
  );
}
