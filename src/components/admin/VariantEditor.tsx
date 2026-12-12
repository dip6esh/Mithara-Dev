import { useState } from "react";
import { ImageIcon, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { uploadMenuImage } from "../../lib/menuImages";
import { variantIdOf } from "../../lib/menuCsv";

/** One variant (pack size, size, flavour...) of a menu item, as edited on the item form. */
export type EditVariant = {
  /** Stable key for the row on screen. */
  key: string;
  /** Database id of an existing variant; empty for a row that has not been saved yet. */
  id?: string;
  /** The variant id already saved for this row (kept when the item has just one price). */
  variantId?: string;
  label: string;
  /** Kept as text while typing. */
  price: string;
  image_url: string;
  is_available: boolean;
  /** This variant's own details (migration 034). Empty = the item's own value is used. Lists are typed with commas. */
  quantity_label: string;
  weight: string;
  ingredients: string;
  allergens: string;
  allergen_notes: string;
  /** Daily stock of THIS size (migration 040), kept as text while typing. Empty = unlimited. */
  daily_stock: string;
  /** Warn when this many or fewer are left. Empty = no alert. Only used when there is a daily stock. */
  low_stock_alert_at: string;
  /** The daily stock this row had when the form was opened, to tell whether it was changed. Missing = a new row. */
  saved_daily_stock?: string;
};

let counter = 0;
export const newVariantKey = () => `v${Date.now().toString(36)}${counter++}`;
export const blankVariant = (over: Partial<EditVariant> = {}): EditVariant => ({
  key: newVariantKey(),
  label: "",
  price: "",
  image_url: "",
  is_available: true,
  quantity_label: "",
  weight: "",
  ingredients: "",
  allergens: "",
  allergen_notes: "",
  daily_stock: "",
  low_stock_alert_at: "",
  ...over,
});

export type VariantProblem = string | null;

/** What is wrong with the list, in plain words, or null when it can be saved. */
export function checkVariants(rows: EditVariant[]): VariantProblem {
  if (rows.length === 0) return "Add at least one price.";
  const single = rows.length === 1;
  const ids = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const where = single ? "The price" : `Variant ${i + 1}`;
    const price = Number(r.price);
    if (r.price.trim() === "" || !Number.isInteger(price) || price <= 0) return `${where} must be a whole rupee amount above 0.`;
    if (!single) {
      if (!r.label.trim()) return `Variant ${i + 1} needs a name (for example 6 pc).`;
      const id = variantIdOf(r.label);
      if (ids.has(id)) return `"${r.label.trim()}" is used twice. Give each variant a different name.`;
      ids.add(id);
    }
  }
  for (const [i, r] of rows.entries()) {
    const where = single ? "The daily stock" : `Variant ${i + 1}'s daily stock`;
    const stock = r.daily_stock.trim();
    if (stock !== "" && (!/^\d+$/.test(stock) || Number(stock) > 100000)) return `${where} must be a whole number, or empty for unlimited.`;
    const alert = r.low_stock_alert_at.trim();
    if (stock !== "" && alert !== "" && (!/^\d+$/.test(alert) || Number(alert) > Number(stock))) {
      return `${single ? "The" : `Variant ${i + 1}'s`} low-stock alert must be a whole number from 0 up to its daily stock (${stock}).`;
    }
  }
  if (!rows.some((r) => r.is_available)) return "At least one variant must be available.";
  return null;
}

/**
 * Prices and photos for an item. One row = a plain price. Several rows = variants, each with its own name,
 * price and photo (any number, for any item). A variant without a photo shows the item's main photo on the website.
 */
export function VariantEditor({
  rows,
  onChange,
  folder,
  baseName,
  loading,
}: {
  rows: EditVariant[];
  onChange: (next: EditVariant[]) => void;
  /** Storage folder (the category) and a name to build photo file names from. */
  folder: string;
  baseName: string;
  loading?: boolean;
}) {
  const [uploading, setUploading] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const single = rows.length === 1;
  const hasDetails = (r: EditVariant) => !!(r.quantity_label || r.weight || r.ingredients || r.allergens || r.allergen_notes);
  const toggle = (key: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const patch = (key: string, over: Partial<EditVariant>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...over } : r)));

  const upload = async (r: EditVariant, file: File | undefined) => {
    if (!file) return;
    setUploading(r.key);
    try {
      const url = await uploadMenuImage(file, folder || "menu", `${baseName || "item"}-${variantIdOf(r.label) || "std"}`);
      patch(r.key, { image_url: url });
      toast.success("Photo uploaded. Save the item to use it.");
    } catch (e: any) {
      toast.error(e?.message || "Could not upload the photo");
    } finally {
      setUploading(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 p-3 text-xs text-neutral-400">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading prices…
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-medium text-neutral-300">
          {single ? "Price *" : "Variants and prices *"}
        </label>
        <button
          type="button"
          onClick={() => onChange([...rows, blankVariant()])}
          className="inline-flex items-center gap-1 rounded-full border border-neutral-700 bg-neutral-900 px-3 py-1 text-[11px] font-medium text-neutral-200 hover:border-amber-500/50 hover:text-amber-300"
        >
          <Plus className="h-3.5 w-3.5" /> Add variant
        </button>
      </div>

      <ul className="space-y-2">
        {rows.map((r, i) => (
          <li key={r.key} className="rounded-xl border border-neutral-800 bg-neutral-950 p-2.5">
            <div className="flex items-center gap-2.5">
              {!single && (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900">
                  {r.image_url ? <img src={r.image_url} alt="" className="h-full w-full object-cover" /> : <ImageIcon className="h-5 w-5 text-neutral-600" />}
                </div>
              )}
              {!single && (
                <input
                  type="text"
                  value={r.label}
                  onChange={(e) => patch(r.key, { label: e.target.value })}
                  placeholder="Name, e.g. 6 pc"
                  aria-label={`Variant ${i + 1} name`}
                  className="min-w-0 flex-1 rounded-lg border border-neutral-800 bg-neutral-900 p-2 text-base text-neutral-200 sm:text-xs focus:outline-none focus:border-amber-500"
                />
              )}
              <div className={`relative ${single ? "w-40" : "w-28"} shrink-0`}>
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-neutral-500">₹</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={r.price}
                  onChange={(e) => patch(r.key, { price: e.target.value.replace(/[^\d]/g, "") })}
                  placeholder="Price"
                  aria-label={single ? "Price" : `Variant ${i + 1} price`}
                  className="w-full rounded-lg border border-neutral-800 bg-neutral-900 p-2 pl-6 text-base text-neutral-200 sm:text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
              {!single && (
                <button
                  type="button"
                  onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
                  aria-label={`Remove variant ${i + 1}`}
                  className="shrink-0 rounded-lg p-2 text-neutral-500 hover:bg-rose-500/10 hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Daily stock of this size alone: each pack size sells out on its own. */}
            <div className={`mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 ${single ? "" : "pl-[3.625rem]"}`}>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-neutral-300">
                Daily stock
                <input
                  type="text"
                  inputMode="numeric"
                  value={r.daily_stock}
                  onChange={(e) => patch(r.key, { daily_stock: e.target.value.replace(/[^\d]/g, "") })}
                  placeholder="Unlimited"
                  aria-label={single ? "Daily stock" : `Variant ${i + 1} daily stock`}
                  className="w-24 rounded-lg border border-neutral-800 bg-neutral-900 p-1.5 text-base text-neutral-200 sm:text-xs focus:border-amber-500 focus:outline-none"
                />
              </label>
              {r.daily_stock.trim() !== "" && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-neutral-300">
                  Warn me at
                  <input
                    type="text"
                    inputMode="numeric"
                    value={r.low_stock_alert_at}
                    onChange={(e) => patch(r.key, { low_stock_alert_at: e.target.value.replace(/[^\d]/g, "") })}
                    placeholder="No alert"
                    aria-label={single ? "Low-stock alert" : `Variant ${i + 1} low-stock alert`}
                    className="w-20 rounded-lg border border-neutral-800 bg-neutral-900 p-1.5 text-base text-neutral-200 sm:text-xs focus:border-amber-500 focus:outline-none"
                  />
                  <span className="text-neutral-500">or fewer left</span>
                </label>
              )}
            </div>

            {!single && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 pl-[3.625rem]">
                <label
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1 text-[11px] font-medium text-neutral-200 hover:border-amber-500/50 hover:text-amber-300 ${uploading === r.key ? "pointer-events-none opacity-60" : ""}`}
                >
                  {uploading === r.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  {r.image_url ? "Replace photo" : "Upload photo"}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      void upload(r, f);
                    }}
                  />
                </label>
                {r.image_url && (
                  <button type="button" onClick={() => patch(r.key, { image_url: "" })} className="text-[11px] text-neutral-400 hover:text-rose-300">
                    Remove photo
                  </button>
                )}
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-neutral-300">
                  <input
                    type="checkbox"
                    checked={r.is_available}
                    onChange={(e) => patch(r.key, { is_available: e.target.checked })}
                    className="h-3.5 w-3.5 accent-amber-400"
                  />
                  Available to order
                </label>
                <button
                  type="button"
                  onClick={() => toggle(r.key)}
                  aria-expanded={open.has(r.key)}
                  className="text-[11px] font-medium text-neutral-300 hover:text-amber-300"
                >
                  {open.has(r.key) ? "Hide details" : hasDetails(r) ? "Details ●" : "Details"}
                </button>
              </div>
            )}

            {!single && open.has(r.key) && (
              <div className="mt-2 grid grid-cols-1 gap-2 pl-[3.625rem] sm:grid-cols-2">
                {(
                  [
                    ["quantity_label", "Quantity", "e.g. 6 pieces"],
                    ["weight", "Weight", "e.g. 250 g"],
                    ["ingredients", "Ingredients", "comma separated"],
                    ["allergens", "Allergens", "e.g. nuts, dairy"],
                  ] as const
                ).map(([field, label, hint]) => (
                  <label key={field} className="block text-[11px] text-neutral-400">
                    {label}
                    <input
                      type="text"
                      value={r[field]}
                      onChange={(e) => patch(r.key, { [field]: e.target.value } as Partial<EditVariant>)}
                      placeholder={hint}
                      className="mt-0.5 w-full rounded-lg border border-neutral-800 bg-neutral-900 p-2 text-base text-neutral-200 sm:text-xs focus:border-amber-500 focus:outline-none"
                    />
                  </label>
                ))}
                <label className="block text-[11px] text-neutral-400 sm:col-span-2">
                  Allergen notes
                  <input
                    type="text"
                    value={r.allergen_notes}
                    onChange={(e) => patch(r.key, { allergen_notes: e.target.value })}
                    placeholder="e.g. may contain traces of peanuts"
                    className="mt-0.5 w-full rounded-lg border border-neutral-800 bg-neutral-900 p-2 text-base text-neutral-200 sm:text-xs focus:border-amber-500 focus:outline-none"
                  />
                </label>
                <p className="text-[11px] text-neutral-500 sm:col-span-2">
                  Leave a field empty to use the item&apos;s own value. The website currently shows the item&apos;s own allergens and ingredients
                  (set above), not these per-size ones.
                </p>
              </div>
            )}
          </li>
        ))}
      </ul>

      <p className="text-[11px] text-neutral-500">
        {single
          ? "One price for the whole item. Use Add variant for pack sizes, sizes or flavours, each with its own price, photo and details."
          : "Customers see each variant with its price. A variant without a photo shows the item's main photo. These prices are what checkout charges."}
      </p>
    </div>
  );
}
