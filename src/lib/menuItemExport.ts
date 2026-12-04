import { exportMenuCsv, type ExportProduct, type ExportVariant } from "./menuCsv";
import { menuImagePath } from "./menuImages";
import type { Product, ProductVariant } from "./types";

const extOf = (url: string) => {
  const m = /\.([a-z0-9]+)$/i.exec((menuImagePath(url) ?? url).split("?")[0]);
  return (m?.[1] ?? "jpg").toLowerCase();
};

function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Saves one menu item so it can be put back later: a CSV in the same format as the menu import (details, every
 * variant with its price, quantity, weight, ingredients and allergens), plus the item's photo files. The CSV names
 * the photo files, so choosing the CSV and the photos together in Import brings the item back with its photos.
 */
export async function downloadItemPackage(product: Product, variants: ProductVariant[]): Promise<{ photos: number; failed: number }> {
  const files: { name: string; url: string }[] = [];
  // Photos in our storage are saved as files and named in the CSV; any other address stays as it is.
  const nameFor = (url: string | null | undefined, part: string): string | null => {
    if (!url) return null;
    if (!menuImagePath(url)) return url;
    const name = `${product.slug}-${part}.${extOf(url)}`;
    files.push({ name, url });
    return name;
  };
  const exportProduct = { ...product, image_url: nameFor(product.image_url, "main") } as unknown as ExportProduct;
  const exportVariants = variants.map((v) => ({ ...v, image_url: nameFor(v.image_url, v.variant_id || "std") })) as unknown as ExportVariant[];
  const csv = exportMenuCsv([exportProduct], exportVariants);
  saveBlob(`${product.slug}-details.csv`, new Blob([csv], { type: "text/csv;charset=utf-8" }));

  let failed = 0;
  for (const f of files) {
    try {
      await pause(350); // browsers ask once before saving several files; a short gap keeps them all
      const res = await fetch(f.url);
      if (!res.ok) throw new Error(String(res.status));
      saveBlob(f.name, await res.blob());
    } catch {
      failed++;
    }
  }
  return { photos: files.length - failed, failed };
}
