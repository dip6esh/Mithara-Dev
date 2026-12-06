import { useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { ModalBackdrop } from "../ModalBackdrop";
import { downloadItemPackage } from "../../lib/menuItemExport";
import { menuImagePath, removeUnusedMenuImages } from "../../lib/menuImages";
import type { Product, ProductVariant } from "../../lib/types";

/** The variants (price rows) of an item: the ones linked to it, plus same-name rows in the same category. */
export async function loadItemVariants(p: Pick<Product, "id" | "category" | "name">): Promise<ProductVariant[]> {
  const [byId, byName] = await Promise.all([
    supabase.from("product_variants").select("*").eq("product_id", p.id),
    supabase.from("product_variants").select("*").ilike("category", p.category),
  ]);
  if (byId.error) throw byId.error;
  if (byName.error) throw byName.error;
  const all = new Map<string, ProductVariant>();
  for (const v of (byId.data ?? []) as ProductVariant[]) all.set(v.id, v);
  for (const v of (byName.data ?? []) as ProductVariant[]) {
    if (v.item_name.trim().toLowerCase() === p.name.trim().toLowerCase()) all.set(v.id, v);
  }
  return [...all.values()].sort((a, b) => a.sort_order - b.sort_order);
}

/**
 * "Delete" for a menu item: removes the item, its price rows and its photos from Supabase for good.
 * Past orders, invoices and reports are not affected (they keep their own copy of the item's name and price).
 */
export function DeleteMenuItemDialog({ product, onClose, onDone }: { product: Product; onClose: () => void; onDone: () => void }) {
  const [variants, setVariants] = useState<ProductVariant[] | null>(null);
  const [downloaded, setDownloaded] = useState<"" | "busy" | "done">("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    loadItemVariants(product)
      .then((v) => live && setVariants(v))
      .catch(() => live && setVariants([]));
    return () => {
      live = false;
    };
  }, [product]);

  const photos = [product.image_url, ...(variants ?? []).map((v) => v.image_url)].filter((u) => !!menuImagePath(u)).length;

  const download = async () => {
    if (!variants) return;
    setDownloaded("busy");
    try {
      const r = await downloadItemPackage(product, variants);
      setDownloaded("done");
      toast.success(
        r.failed > 0
          ? `Saved the details and ${r.photos} photo(s). ${r.failed} photo(s) could not be saved.`
          : `Saved the details${r.photos ? ` and ${r.photos} photo(s)` : ""}. To put it back, choose these files in Import.`,
      );
    } catch (e) {
      setDownloaded("");
      toast.error((e as { message?: string })?.message || "Could not save the item's details");
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("delete_menu_item", { p_product_id: product.id });
      if (error) {
        throw new Error(
          /could not find the function|schema cache|does not exist/i.test(error.message)
            ? "Deleting is not set up yet. Run migration 034_delete_menu_items_for_good.sql in Supabase."
            : error.message,
        );
      }
      const urls = ((data as { photos?: string[] } | null)?.photos ?? []) as string[];
      let removed = 0;
      try {
        removed = await removeUnusedMenuImages(urls);
      } catch {
        /* the item is gone; a leftover photo file can be removed later from Clean up */
      }
      toast.success(`"${product.name}" deleted${removed ? ` with ${removed} photo(s)` : ""}`);
      onDone();
    } catch (e) {
      toast.error((e as { message?: string })?.message || "Could not delete the item");
      setBusy(false);
    }
  };

  return (
    <ModalBackdrop onClose={() => (busy ? undefined : onClose())}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-item-title"
        className="adm-modal relative max-h-[90vh] w-full max-w-md overflow-y-auto admin-theme rounded-2xl border border-border bg-card p-6 text-foreground shadow-2xl"
      >
        <h2 id="delete-item-title" className="text-lg font-semibold tracking-tight text-foreground">
          Delete &quot;{product.name}&quot; for good?
        </h2>

        <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-950/40 px-3.5 py-3 text-sm">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-neutral-400">This will remove</p>
          {variants === null ? (
            <p className="flex items-center gap-2 text-neutral-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Checking…
            </p>
          ) : (
            <ul className="list-disc space-y-0.5 pl-5 text-neutral-200">
              <li>The item and its details (description, ingredients, allergens, stock)</li>
              <li>
                {variants.length} price option{variants.length === 1 ? "" : "s"}
              </li>
              <li>
                {photos} photo{photos === 1 ? "" : "s"} from storage
              </li>
            </ul>
          )}
        </div>

        <p className="mt-3 text-xs leading-relaxed text-neutral-400">
          It cannot be undone. Past orders, invoices and reports are not affected: they keep their own copy of the item&apos;s name and price.
        </p>

        <button
          type="button"
          onClick={() => void download()}
          disabled={variants === null || downloaded === "busy" || busy}
          className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-full border border-border bg-card px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-secondary disabled:opacity-60"
        >
          {downloaded === "busy" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {downloaded === "done" ? "Saved. Save again" : "Save its details and photos first (optional)"}
        </button>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-full border border-border bg-card px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-secondary disabled:opacity-60"
          >
            Keep item
          </button>
          <button
            type="button"
            onClick={() => void remove()}
            disabled={busy || variants === null}
            className="rounded-xl bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Deleting…" : "Delete for good"}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
