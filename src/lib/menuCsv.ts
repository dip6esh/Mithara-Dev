/**
 * Menu <-> CSV.
 *
 * One row per menu item. Lists use "|" between values. Prices are written as two parallel lists:
 *   pack_sizes = "6 pc|9 pc|12 pc|18 pc"   prices_inr = "700|975|1225|1800"
 * An item with a single price leaves pack_sizes empty and has one number in prices_inr.
 * Each variant can have its own photo: pack_images lists one photo per variant in the same order, and an empty
 * slot means "use the item's main photo", e.g.  6pc.jpg||18pc.jpg  (the 9 pc and 12 pc show the main photo).
 * "variants", "variant_images" and "prices" are accepted as alternative column names.
 * A variant can also have its own details, again one slot per variant in the same order (empty = use the item's):
 *   pack_quantities "6 pieces||12 pieces"   pack_weights "250 g||500 g"   pack_allergen_details "may contain nuts"
 *   pack_ingredients and pack_allergens use ";" between values inside one variant, e.g.  pistachio;butter||pistachio;honey
 * The same file can be exported from the admin page, edited in Excel / Google Sheets and uploaded again.
 */

export const MENU_CSV_COLUMNS = [
  "category",
  "name",
  "slug",
  "status",
  "sort_order",
  "is_featured",
  "description",
  "topping",
  "weight",
  "ingredients",
  "allergens",
  "allergen_details",
  "dietary",
  "temperature",
  "shelf_life",
  "storage",
  "pack_sizes",
  "prices_inr",
  "pack_images",
  "pack_quantities",
  "pack_weights",
  "pack_ingredients",
  "pack_allergens",
  "pack_allergen_details",
  "image_file",
  "image_alt",
] as const;

export type MenuCsvColumn = (typeof MENU_CSV_COLUMNS)[number];

export const MENU_CATEGORIES = ["kunafa", "baklava", "gelato"] as const;
export const MENU_STATUSES = ["active", "sold_out", "hidden", "draft"] as const;

/** The allergens the website draws an icon for. Anything else is kept as free text in allergen_details. */
export const ALLERGEN_KEYS = ["dairy", "gluten", "nuts", "peanuts", "soy", "spices", "eggs", "sesame"] as const;

/* ───────────────────────── CSV text <-> rows ───────────────────────── */

/** Parses CSV text (quotes, commas and line breaks inside quotes, CRLF, a leading BOM). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

export function toCsv(rows: string[][]): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  // BOM so Excel opens the file as UTF-8 (the rupee sign and accents survive).
  return "\uFEFF" + rows.map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
}

/* ───────────────────────── validation ───────────────────────── */

export type MenuCsvItem = {
  line: number; // line in the file (header is line 1)
  category: string;
  name: string;
  slug: string;
  status: string;
  sort_order: number;
  is_featured: boolean;
  description: string;
  topping: string;
  weight: string;
  ingredients: string[];
  allergens: string[];
  allergen_details: string;
  dietary: string[];
  temperature: string;
  shelf_life: string;
  storage: string;
  /** Pack-size options. A single-price item has one option with variantId "std". */
  options: {
    variantId: string;
    label: string;
    priceInr: number;
    image_file: string;
    quantity: string;
    weight: string;
    ingredients: string[];
    allergens: string[];
    allergen_details: string;
  }[];
  image_file: string;
  image_alt: string;
};

export type MenuCsvProblem = { line: number; name: string; message: string };

export type ParsedMenuCsv = {
  items: MenuCsvItem[];
  errors: MenuCsvProblem[];
  warnings: MenuCsvProblem[];
  /** Columns that are missing from the header (required ones make the whole file unusable). */
  missingColumns: string[];
  unknownColumns: string[];
};

const REQUIRED: MenuCsvColumn[] = ["category", "name", "prices_inr"];

const list = (v: string) =>
  v
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);

/** Like list() but keeps empty slots, so "a.jpg||c.jpg" stays three entries (the middle one empty). */
const slots = (v: string) => (v.trim() === "" ? [] : v.split("|").map((s) => s.trim()));

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

const truthy = (v: string) => ["true", "yes", "y", "1"].includes(v.trim().toLowerCase());

/** "6 pc" -> "6pc": the id stored with the price and used by the cart. */
export const variantIdOf = (label: string) => label.toLowerCase().replace(/\s+/g, "");

export function parseMenuCsv(text: string): ParsedMenuCsv {
  const table = parseCsv(text);
  const out: ParsedMenuCsv = { items: [], errors: [], warnings: [], missingColumns: [], unknownColumns: [] };
  if (table.length === 0) {
    out.errors.push({ line: 1, name: "", message: "The file is empty." });
    return out;
  }
  const ALIASES: Record<string, string> = { variants: "pack_sizes", variant_images: "pack_images", prices: "prices_inr" };
  const header = table[0].map((h) => {
    const k = h.trim().toLowerCase();
    return ALIASES[k] ?? k;
  });
  const col = new Map<string, number>();
  header.forEach((h, i) => {
    if (h && !col.has(h)) col.set(h, i);
  });
  out.unknownColumns = header.filter((h) => h && !(MENU_CSV_COLUMNS as readonly string[]).includes(h));
  out.missingColumns = REQUIRED.filter((c) => !col.has(c));
  if (out.missingColumns.length) {
    out.errors.push({
      line: 1,
      name: "",
      message: `Missing required column${out.missingColumns.length > 1 ? "s" : ""}: ${out.missingColumns.join(", ")}.`,
    });
    return out;
  }

  const seenSlug = new Map<string, number>();
  const seenName = new Map<string, number>();

  table.slice(1).forEach((cells, idx) => {
    const line = idx + 2;
    const get = (c: MenuCsvColumn) => (cells[col.get(c) ?? -1] ?? "").trim();
    const name = get("name");
    const fail = (message: string) => out.errors.push({ line, name, message });
    const warn = (message: string) => out.warnings.push({ line, name, message });

    if (!name) return fail("Item name is empty.");
    const category = get("category").toLowerCase();
    if (!(MENU_CATEGORIES as readonly string[]).includes(category)) {
      return fail(`Category "${get("category")}" is not one of: ${MENU_CATEGORIES.join(", ")}.`);
    }
    const status = (get("status") || "active").toLowerCase().replace(/\s+/g, "_");
    if (!(MENU_STATUSES as readonly string[]).includes(status)) {
      return fail(`Status "${get("status")}" is not one of: ${MENU_STATUSES.join(", ")}.`);
    }

    // Prices
    const sizes = list(get("pack_sizes"));
    const amountText = list(get("prices_inr"));
    const amounts = amountText.map((a) => Number(a.replace(/[₹,\s]/g, "")));
    if (amounts.length === 0) return fail("No price given (prices_inr).");
    if (amounts.some((a) => !Number.isFinite(a) || a < 0 || !Number.isInteger(a))) {
      return fail(`Prices must be whole rupee amounts, e.g. 700 or 700|975. Found "${get("prices_inr")}".`);
    }
    if (sizes.length === 0 && amounts.length > 1) {
      return fail("There are several prices but no pack_sizes. List the sizes too, e.g. 6 pc|9 pc.");
    }
    if (sizes.length > 0 && sizes.length !== amounts.length) {
      return fail(`${sizes.length} pack size(s) but ${amounts.length} price(s). They must match one to one.`);
    }
    const pics = slots(get("pack_images"));
    if (pics.length > (sizes.length || 1)) {
      return fail(`${pics.length} variant photo slots but only ${sizes.length || 1} variant(s). Use one slot per variant, in the same order.`);
    }
    if (sizes.length === 0 && pics.some(Boolean)) warn("This item has a single price, so pack_images is ignored. Use image_file for its photo.");
    // Per-variant details: one slot per variant, same order as the sizes (an empty slot = use the item's own).
    const detailSlots = (c: MenuCsvColumn, label: string) => {
      const v = slots(get(c));
      if (v.length > (sizes.length || 1)) {
        fail(`${v.length} ${label} slots but only ${sizes.length || 1} variant(s). Use one slot per variant, in the same order.`);
        return null;
      }
      if (sizes.length === 0 && v.some(Boolean)) warn(`This item has a single price, so ${c} is ignored. Use the item's own columns.`);
      return v;
    };
    const qtySlots = detailSlots("pack_quantities", "quantity");
    const weightSlots = detailSlots("pack_weights", "weight");
    const ingSlots = detailSlots("pack_ingredients", "ingredients");
    const allergySlots = detailSlots("pack_allergens", "allergen");
    const allergyNoteSlots = detailSlots("pack_allergen_details", "allergen details");
    if (!qtySlots || !weightSlots || !ingSlots || !allergySlots || !allergyNoteSlots) return;
    const inner = (v: string | undefined) =>
      (v ?? "")
        .split(";")
        .map((x) => x.trim())
        .filter(Boolean);
    const options = (sizes.length ? sizes : ["std"]).map((label, i) => ({
      variantId: sizes.length ? variantIdOf(label) : "std",
      label: sizes.length ? label : "",
      priceInr: amounts[i],
      image_file: sizes.length ? (pics[i] ?? "") : "",
      quantity: sizes.length ? (qtySlots[i] ?? "") : "",
      weight: sizes.length ? (weightSlots[i] ?? "") : "",
      ingredients: sizes.length ? inner(ingSlots[i]) : [],
      allergens: sizes.length ? inner(allergySlots[i]).map((a) => a.toLowerCase()) : [],
      allergen_details: sizes.length ? (allergyNoteSlots[i] ?? "") : "",
    }));
    if (new Set(options.map((o) => o.variantId)).size !== options.length) {
      return fail("The same pack size appears twice.");
    }

    const slug = get("slug") ? slugify(get("slug")) : slugify(name);
    if (!slug) return fail("Could not make a web-safe slug from this name. Add a slug.");
    const sortRaw = get("sort_order");
    const sort = sortRaw === "" ? idx + 1 : Number(sortRaw);
    if (!Number.isFinite(sort)) return fail(`sort_order "${sortRaw}" is not a number.`);

    const nameKey = `${category}|${name.toLowerCase()}`;
    if (seenName.has(nameKey)) return fail(`Same item as line ${seenName.get(nameKey)} (same category and name).`);
    if (seenSlug.has(slug)) return fail(`Slug "${slug}" is already used on line ${seenSlug.get(slug)}.`);
    seenName.set(nameKey, line);
    seenSlug.set(slug, line);

    const allergens = list(get("allergens")).map((a) => a.toLowerCase());
    const unknownAllergen = allergens.filter((a) => !(ALLERGEN_KEYS as readonly string[]).includes(a));
    if (unknownAllergen.length) warn(`Allergen key(s) not recognised for an icon: ${unknownAllergen.join(", ")}. Kept as written.`);
    if (!get("description")) warn("No description.");
    if (!get("ingredients")) warn("No ingredients listed.");

    out.items.push({
      line,
      category,
      name,
      slug,
      status,
      sort_order: sort,
      is_featured: truthy(get("is_featured")),
      description: get("description"),
      topping: get("topping"),
      weight: get("weight"),
      ingredients: list(get("ingredients")),
      allergens,
      allergen_details: get("allergen_details"),
      dietary: list(get("dietary")),
      temperature: get("temperature"),
      shelf_life: get("shelf_life"),
      storage: get("storage"),
      options,
      image_file: get("image_file"),
      image_alt: get("image_alt"),
    });
  });

  if (out.items.length === 0 && out.errors.length === 0) out.errors.push({ line: 2, name: "", message: "No menu rows found under the header." });
  return out;
}

/* ───────────────────────── price text the website understands ───────────────────────── */

const rupee = (n: number) => `₹${Math.round(n).toLocaleString("en-IN").replace(/,/g, "")}`;

/** "₹ 400/-" for one price, "6pc/9pc/12pc/18pc - ₹700/₹975/₹1225/₹1800" for pack sizes (what parsePricing reads). */
export function priceLabelOf(options: { label: string; priceInr: number }[]): string {
  if (options.length === 1 && !options[0].label) return `₹ ${Math.round(options[0].priceInr)}/-`;
  return `${options.map((o) => o.label.replace(/\s+/g, "")).join("/")} - ${options.map((o) => rupee(o.priceInr)).join("/")}`;
}

/* ───────────────────────── matching against what is already saved ───────────────────────── */

export type ExistingProduct = {
  id: string;
  slug: string;
  category: string;
  name: string;
  status: string;
  image_url?: string | null;
};

export type ImportAction = "create" | "update";

export type ImageSource =
  | { kind: "none" }
  | { kind: "keep"; url: string }
  | { kind: "upload"; file: string }
  | { kind: "missing"; file: string };

export type PlannedItem = {
  item: MenuCsvItem;
  action: ImportAction;
  existing?: ExistingProduct;
  /** The item's main photo and where it will come from. */
  image: ImageSource;
  /** One entry per variant, same order as item.options. */
  optionImages: ImageSource[];
};

const imageSource = (file: string, current: string | null | undefined, available: Set<string>): ImageSource => {
  if (file) {
    if (/^https?:\/\//i.test(file)) return { kind: "keep", url: file };
    if (available.has(file.toLowerCase())) return { kind: "upload", file };
    if (current) return { kind: "keep", url: current };
    return { kind: "missing", file };
  }
  return current ? { kind: "keep", url: current } : { kind: "none" };
};

export const variantKey = (category: string, name: string, variantId: string) => `${category.toLowerCase()}|${name.toLowerCase()}|${variantId}`;

/**
 * Decides, for each CSV row, whether it creates a new menu item or updates one that is already there, and where
 * the item's photo and each variant's photo come from.
 * Match order: same category + name, then same slug. `availableImages` are the photo file names provided with the CSV
 * (lower case). `existingVariantImages` maps variantKey(...) to a photo already saved for that variant.
 */
export function planImport(
  items: MenuCsvItem[],
  existing: ExistingProduct[],
  availableImages: Set<string>,
  existingVariantImages: Map<string, string> = new Map(),
): PlannedItem[] {
  const byName = new Map(existing.map((p) => [`${p.category}|${p.name.toLowerCase()}`, p]));
  const bySlug = new Map(existing.map((p) => [p.slug, p]));
  return items.map((item) => {
    const found = byName.get(`${item.category}|${item.name.toLowerCase()}`) ?? bySlug.get(item.slug);
    return {
      item,
      action: found ? "update" : "create",
      existing: found,
      image: imageSource(item.image_file, found?.image_url, availableImages),
      optionImages: item.options.map((o) =>
        imageSource(o.image_file, existingVariantImages.get(variantKey(item.category, item.name, o.variantId)), availableImages),
      ),
    };
  });
}

/* ───────────────────────── export what is saved now ───────────────────────── */

export type ExportProduct = {
  category: string;
  name: string;
  slug: string;
  status: string;
  sort_order: number;
  is_featured: boolean;
  description: string | null;
  topping: string | null;
  weight: string | null;
  ingredients: string[] | null;
  allergens: string[] | null;
  allergen_notes: string | null;
  dietary: string[] | null;
  temperature: string | null;
  shelf_life: string | null;
  storage: string | null;
  image_url: string | null;
  image_alt: string | null;
};
export type ExportVariant = {
  category: string;
  item_name: string;
  variant_id: string;
  label: string | null;
  price_inr: number;
  sort_order: number;
  image_url?: string | null;
  quantity_label?: string | null;
  weight?: string | null;
  ingredients?: string[] | null;
  allergens?: string[] | null;
  allergen_notes?: string | null;
};

export function exportMenuCsv(products: ExportProduct[], variants: ExportVariant[]): string {
  const rows: string[][] = [MENU_CSV_COLUMNS.slice() as string[]];
  for (const p of products) {
    const vs = variants
      .filter((v) => v.category.toLowerCase() === p.category.toLowerCase() && v.item_name.toLowerCase() === p.name.toLowerCase())
      .sort((a, b) => a.sort_order - b.sort_order);
    const tiered = vs.length > 1 || (vs.length === 1 && vs[0].variant_id !== "std");
    rows.push([
      p.category,
      p.name,
      p.slug,
      p.status,
      String(p.sort_order ?? ""),
      p.is_featured ? "true" : "false",
      p.description ?? "",
      p.topping ?? "",
      p.weight ?? "",
      (p.ingredients ?? []).join("|"),
      (p.allergens ?? []).join("|"),
      p.allergen_notes ?? "",
      (p.dietary ?? []).join("|"),
      p.temperature ?? "",
      p.shelf_life ?? "",
      p.storage ?? "",
      tiered ? vs.map((v) => v.label || v.variant_id).join("|") : "",
      vs.map((v) => String(v.price_inr)).join("|"),
      tiered && vs.some((v) => v.image_url) ? vs.map((v) => v.image_url ?? "").join("|") : "",
      tiered && vs.some((v) => v.quantity_label) ? vs.map((v) => v.quantity_label ?? "").join("|") : "",
      tiered && vs.some((v) => v.weight) ? vs.map((v) => v.weight ?? "").join("|") : "",
      tiered && vs.some((v) => v.ingredients?.length) ? vs.map((v) => (v.ingredients ?? []).join(";")).join("|") : "",
      tiered && vs.some((v) => v.allergens?.length) ? vs.map((v) => (v.allergens ?? []).join(";")).join("|") : "",
      tiered && vs.some((v) => v.allergen_notes) ? vs.map((v) => v.allergen_notes ?? "").join("|") : "",
      p.image_url ?? "",
      p.image_alt ?? "",
    ]);
  }
  return toCsv(rows);
}
