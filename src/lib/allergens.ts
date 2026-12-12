/**
 * Allergens of a menu item. Two things are stored on the item and the website shows them as one list:
 *   allergens        the ticked allergens, e.g. ["dairy", "nuts"]
 *   allergen_notes   optional detail for some of them, e.g. "Tree Nuts (Pistachio) | Dairy (milk, cream)"
 * The website shows every ticked allergen, with its detail in brackets when it has one. (It used to show only the
 * detail text whenever there was any, which hid the other ticked allergens.)
 */
export type AllergenRow = {
  /** What is stored in `allergens` (e.g. "nuts"). */
  key: string;
  /** The name shown on the website (e.g. "Tree Nuts"). */
  name: string;
  /** The text in brackets (e.g. "Pistachio"), or "" for none. */
  detail: string;
};

/** Which kind of allergen a text is, so "Tree Nuts (Pistachio)" and the ticked "nuts" are recognised as the same one. */
export function allergenGroup(text: string): string {
  const t = text.replace(/\(.*\)/, "").trim().toLowerCase();
  if (/dairy|milk|cheese|cream|butter|lactose/.test(t)) return "dairy";
  if (/gluten|wheat|flour/.test(t)) return "gluten";
  if (/peanut/.test(t)) return "peanuts";
  if (/\bnuts?\b|pistachio|hazelnut|almond|walnut|cashew|pecan/.test(t)) return "nuts";
  if (/spice|vanilla|saffron|cardamom/.test(t)) return "spices";
  if (/\bsoy/.test(t)) return "soy";
  if (/\begg/.test(t)) return "egg";
  if (/sesame/.test(t)) return "sesame";
  return t;
}

const capitalise = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "Tree Nuts (Pistachio) | Dairy" -> [{name: "Tree Nuts", detail: "Pistachio"}, {name: "Dairy", detail: ""}] */
export function parseAllergenNotes(notes: string | null | undefined): Array<{ name: string; detail: string }> {
  return (notes ?? "")
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = s.match(/^([^(]+?)\s*(?:\((.*)\))?$/);
      return { name: (m?.[1] ?? s).trim(), detail: (m?.[2] ?? "").trim() };
    });
}

/**
 * The one list of allergens: every ticked allergen, with its detail from the notes when the notes mention it.
 * Notes about an allergen that is not ticked are kept as their own entries, so nothing typed is lost.
 */
export function allergenRows(allergens: string[] | null | undefined, notes: string | null | undefined): AllergenRow[] {
  const entries = parseAllergenNotes(notes);
  const used = new Set<number>();
  const rows: AllergenRow[] = [];
  const seen = new Set<string>();
  for (const a of allergens ?? []) {
    const key = a.trim();
    if (!key || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    const group = allergenGroup(key);
    const at = entries.findIndex((e, i) => !used.has(i) && allergenGroup(e.name) === group);
    if (at >= 0) {
      used.add(at);
      rows.push({ key, name: entries[at].name, detail: entries[at].detail });
    } else {
      rows.push({ key, name: capitalise(key), detail: "" });
    }
  }
  entries.forEach((e, i) => {
    if (used.has(i) || seen.has(e.name.toLowerCase())) return;
    rows.push({ key: e.name.toLowerCase(), name: e.name, detail: e.detail });
  });
  return rows;
}

/** How one allergen reads on the website: "Tree Nuts (Pistachio)" or just "Dairy". */
export const allergenLabel = (r: Pick<AllergenRow, "name" | "detail">) => (r.detail.trim() ? `${r.name} (${r.detail.trim()})` : r.name);

/** The text stored in `allergen_notes`: only the allergens that have a detail. Empty string = none. */
export const rowsToNotes = (rows: AllergenRow[]) =>
  rows
    .filter((r) => r.detail.trim())
    .map((r) => allergenLabel(r))
    .join(" | ");
