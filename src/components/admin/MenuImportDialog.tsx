import { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, ImagePlus, Loader2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { ModalBackdrop } from "../ModalBackdrop";
import {
  exportMenuCsv,
  parseMenuCsv,
  planImport,
  priceLabelOf,
  type ExportProduct,
  type ExportVariant,
  type ExistingProduct,
  type ImageSource,
  type ParsedMenuCsv,
  type PlannedItem,
  variantKey,
} from "../../lib/menuCsv";
import { isImageFile, removeUnusedMenuImages, uploadMenuImage } from "../../lib/menuImages";

type Props = { onClose: () => void; onDone: () => void };
type Result = { created: number; updated: number; hidden: number; failed: { name: string; message: string }[] };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function MenuImportDialog({ onClose, onDone }: Props) {
  const csvInput = useRef<HTMLInputElement>(null);
  const imgInput = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<ParsedMenuCsv | null>(null);
  const [images, setImages] = useState<Map<string, File>>(new Map());
  const [existing, setExisting] = useState<ExistingProduct[] | null>(null);
  // Photos already saved for variants, and whether the database can hold them yet (migration 031).
  const [variantImages, setVariantImages] = useState<Map<string, string>>(new Map());
  const [variantPhotosSupported, setVariantPhotosSupported] = useState(true);
  const [hideOthers, setHideOthers] = useState(false);
  const [busy, setBusy] = useState<"" | "loading" | "importing" | "exporting">("");
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  const loadExisting = async (): Promise<ExistingProduct[]> => {
    const { data, error } = await supabase
      .from("products")
      .select("id, slug, category, name, status, image_url")
      .neq("status", "deleted");
    if (error) throw error;
    return (data ?? []) as ExistingProduct[];
  };

  const onCsv = async (file: File | undefined) => {
    if (!file) return;
    setBusy("loading");
    setResult(null);
    try {
      const text = await file.text();
      setFileName(file.name);
      setParsed(parseMenuCsv(text));
      setExisting(await loadExisting());
      let { data: vimgs, error: vimgErr } = await supabase.from("product_variants").select("category, item_name, variant_id, image_url");
      if (vimgErr) {
        setVariantPhotosSupported(false); // image_url column missing: migration 031 has not been run
        vimgs = null;
      } else setVariantPhotosSupported(true);
      const m = new Map<string, string>();
      for (const v of (vimgs ?? []) as { category: string; item_name: string; variant_id: string; image_url: string | null }[]) {
        if (v.image_url) m.set(variantKey(v.category, v.item_name, v.variant_id), v.image_url);
      }
      setVariantImages(m);
    } catch (e: any) {
      toast.error(e?.message || "Could not read that file");
    } finally {
      setBusy("");
    }
  };

  const onImages = (list: FileList | null) => {
    if (!list) return;
    const next = new Map(images);
    for (const f of Array.from(list)) if (isImageFile(f.name)) next.set(f.name.toLowerCase(), f);
    setImages(next);
  };

  const plan: PlannedItem[] = useMemo(
    () => (parsed && existing ? planImport(parsed.items, existing, new Set(images.keys()), variantImages) : []),
    [parsed, existing, images, variantImages],
  );

  const inFile = useMemo(() => new Set(plan.map((p) => p.existing?.id).filter(Boolean) as string[]), [plan]);
  const categoriesInFile = useMemo(() => new Set(plan.map((p) => p.item.category)), [plan]);
  const notInFile = useMemo(
    () => (existing ?? []).filter((p) => categoriesInFile.has(p.category) && !inFile.has(p.id) && p.status !== "hidden"),
    [existing, categoriesInFile, inFile],
  );

  const created = plan.filter((p) => p.action === "create").length;
  const updated = plan.filter((p) => p.action === "update").length;
  const allSources = (p: PlannedItem): ImageSource[] => [p.image, ...p.optionImages];
  const toUpload = plan.reduce((n, p) => n + allSources(p).filter((i) => i.kind === "upload").length, 0);
  const missing = plan.flatMap((p) => allSources(p).filter((i): i is { kind: "missing"; file: string } => i.kind === "missing"));
  const variantPhotoCount = plan.reduce((n, p) => n + p.optionImages.filter((i) => i.kind !== "none").length, 0);
  const canImport = !!parsed && parsed.errors.length === 0 && plan.length > 0 && busy === "";

  const download = (name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportCurrent = async () => {
    setBusy("exporting");
    try {
      const [{ data: products, error }, { data: variants, error: vErr }] = await Promise.all([
        supabase.from("products").select("*").neq("status", "deleted").order("category").order("sort_order"),
        supabase.from("product_variants").select("*"),
      ]);
      if (error) throw error;
      if (vErr) throw vErr;
      download(
        `mithara-menu-${new Date().toISOString().slice(0, 10)}.csv`,
        exportMenuCsv((products ?? []) as ExportProduct[], (variants ?? []) as ExportVariant[]),
      );
    } catch (e: any) {
      toast.error(e?.message || "Could not export the menu");
    } finally {
      setBusy("");
    }
  };

  const runImport = async () => {
    // One import per file: after it has run, choose the file again to run another. This is what stops a double click
    // (or a second upload of the same file) from creating the same items twice.
    if (!parsed || !canImport || result) return;
    setBusy("importing");
    const res: Result = { created: 0, updated: 0, hidden: 0, failed: [] };
    // Photos that this import replaces or drops: removed from storage afterwards (never one another item still uses).
    const oldPhotos: string[] = [];
    let detailsSkipped = false;
    const missingCol = (e: { message?: string } | null) => /column .* does not exist|could not find the .* column|schema cache/i.test(e?.message ?? "");
    try {
      const { data: vdata, error: vErr } = await supabase
        .from("product_variants")
        .select("id, category, item_name, variant_id");
      if (vErr) throw vErr;
      const variantRows = (vdata ?? []) as { id: string; category: string; item_name: string; variant_id: string }[];
      const now = new Date().toISOString();

      for (let i = 0; i < plan.length; i++) {
        const { item, action, existing: found, image } = plan[i];
        setProgress(`Saving ${i + 1} of ${plan.length}: ${item.name}`);
        try {
          let imageUrl: string | null = found?.image_url ?? null;
          if (image.kind === "upload") {
            imageUrl = await uploadMenuImage(images.get(image.file.toLowerCase())!, item.category, item.slug);
            if (found?.image_url && found.image_url !== imageUrl) oldPhotos.push(found.image_url);
          } else if (image.kind === "keep") imageUrl = image.url;

          // Variant photos: new uploads, or the address already saved.
          const optionUrls: (string | null)[] = [];
          for (let k = 0; k < item.options.length; k++) {
            const src = plan[i].optionImages[k];
            if (src.kind === "upload") {
              if (!variantPhotosSupported) optionUrls.push(null);
              else {
                optionUrls.push(await uploadMenuImage(images.get(src.file.toLowerCase())!, item.category, `${item.slug}-${item.options[k].variantId}`));
                const was = variantImages.get(variantKey(item.category, item.name, item.options[k].variantId));
                if (was) oldPhotos.push(was);
              }
            } else if (src.kind === "keep") optionUrls.push(variantPhotosSupported ? src.url : null);
            else optionUrls.push(null);
          }

          const body: Record<string, unknown> = {
            slug: item.slug,
            category: item.category,
            name: item.name,
            description: item.description || null,
            price_label: priceLabelOf(item.options),
            image_url: imageUrl,
            image_alt: item.image_alt || null,
            status: item.status,
            is_available: item.status === "active",
            is_featured: item.is_featured,
            sort_order: item.sort_order,
            allergens: item.allergens,
            allergen_notes: item.allergen_details || null,
            ingredients: item.ingredients,
            topping: item.topping || null,
            weight: item.weight || null,
            dietary: item.dietary,
            temperature: item.temperature || null,
            shelf_life: item.shelf_life || null,
            storage: item.storage || null,
            updated_at: now,
          };

          let productId = found?.id;
          if (action === "update" && found) {
            const { error } = await supabase.from("products").update(body).eq("id", found.id);
            if (error) throw error;
          } else {
            const { data, error } = await supabase.from("products").insert(body).select("id").single();
            if (error) throw error;
            productId = data.id as string;
          }

          // Prices: the rows the cart and checkout charge from.
          const mine = variantRows.filter(
            (v) => v.category.toLowerCase() === item.category && v.item_name.toLowerCase() === item.name.toLowerCase(),
          );
          const keep = new Set<string>();
          for (let k = 0; k < item.options.length; k++) {
            const o = item.options[k];
            keep.add(o.variantId);
            const row = mine.find((v) => v.variant_id === o.variantId);
            const vBody: Record<string, unknown> = {
              product_id: productId,
              label: o.label || null,
              price_inr: o.priceInr,
              is_available: item.status !== "draft",
              sort_order: k,
              updated_at: now,
            };
            if (variantPhotosSupported) vBody.image_url = optionUrls[k];
            // This variant's own details (empty = the item's). Sent every time so a cleared slot clears the value.
            const details = {
              quantity_label: o.quantity || null,
              weight: o.weight || null,
              ingredients: o.ingredients.length ? o.ingredients : null,
              allergens: o.allergens.length ? o.allergens : null,
              allergen_notes: o.allergen_details || null,
            };
            const hasDetails = Object.values(details).some((v) => v !== null);
            const write = (b: Record<string, unknown>) =>
              row
                ? supabase.from("product_variants").update(b).eq("id", row.id)
                : supabase.from("product_variants").insert({ ...b, category: cap(item.category), item_name: item.name, variant_id: o.variantId });
            let { error } = await write({ ...vBody, ...details });
            if (error && missingCol(error)) {
              // Migration 034 is not applied yet: save the price and photo, skip the details.
              detailsSkipped = detailsSkipped || hasDetails;
              ({ error } = await write(vBody));
            }
            if (error) throw error;
          }
          // A variant that is no longer in the file is removed, so it can no longer be ordered.
          const goneRows = mine.filter((m) => !keep.has(m.variant_id));
          for (const m of goneRows) {
            const was = variantImages.get(variantKey(item.category, item.name, m.variant_id));
            if (was) oldPhotos.push(was);
          }
          const gone = goneRows.map((m) => m.id);
          if (gone.length > 0) {
            const { error } = await supabase.from("product_variants").delete().in("id", gone);
            if (error) throw error;
          }
          if (action === "create") res.created++;
          else res.updated++;
        } catch (e: any) {
          res.failed.push({ name: item.name, message: e?.message || "Could not save" });
        }
      }

      if (hideOthers && notInFile.length > 0 && res.failed.length === 0) {
        setProgress("Hiding items that are not in the file…");
        const { error } = await supabase
          .from("products")
          .update({ status: "hidden", is_available: false, updated_at: now })
          .in("id", notInFile.map((p) => p.id));
        if (error) res.failed.push({ name: "Hide other items", message: error.message });
        else res.hidden = notInFile.length;
      }
    } catch (e: any) {
      res.failed.push({ name: "Import", message: e?.message || "Import failed" });
    }
    if (oldPhotos.length > 0) {
      setProgress("Removing photos that were replaced…");
      try {
        await removeUnusedMenuImages(oldPhotos);
      } catch {
        /* a leftover file is harmless; the menu clean-up can remove it later */
      }
    }
    if (detailsSkipped) toast.warning("Saved, but variant details (quantity, weight, ingredients, allergens) were skipped. Run migration 034 in Supabase first.");
    setResult(res);
    setBusy("");
    setProgress("");
    if (res.created + res.updated > 0) onDone();
  };

  return (
    <ModalBackdrop onClose={() => busy !== "importing" && onClose()}>
      <div className="adm-modal relative max-h-[90dvh] w-full max-w-3xl overflow-y-auto admin-theme rounded-2xl border border-border bg-card p-5 text-foreground shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">Import or export the menu</h2>
            <p className="mt-1 text-xs text-neutral-400">
              Upload a CSV to create or update many items at once, with their photos and prices. Nothing is saved until you press Import.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy === "importing"}
            aria-label="Close"
            className="rounded-full p-2 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {result ? (
          <div className="mt-5 space-y-3">
            <div className="flex items-start gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
              <div className="text-sm text-neutral-100">
                <p className="font-semibold">
                  {result.created} new, {result.updated} updated{result.hidden ? `, ${result.hidden} hidden` : ""}.
                </p>
                <p className="mt-1 text-xs text-neutral-300">
                  The website only shows this menu after you use "Switch website to this menu" on the Menu page.
                </p>
              </div>
            </div>
            {result.failed.length > 0 && (
              <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
                <p className="font-semibold">{result.failed.length} could not be saved:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {result.failed.map((f, i) => (
                    <li key={i}>
                      {f.name}: {f.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex justify-end">
              <button type="button" onClick={onClose} className="rounded-full bg-[#ebb976] px-5 py-2 text-xs font-semibold text-[#1c1733] hover:bg-[#f2c98a]">
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Step 1 */}
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-neutral-800 bg-neutral-950 p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">1 · Menu file</p>
                <input ref={csvInput} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { void onCsv(e.target.files?.[0]); e.target.value = ""; }} />
                <button
                  type="button"
                  onClick={() => csvInput.current?.click()}
                  disabled={busy !== ""}
                  className="mt-2 inline-flex items-center gap-2 rounded-full border border-neutral-700 bg-neutral-900 px-4 py-2 text-xs font-medium text-neutral-200 hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50"
                >
                  {busy === "loading" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
                  {fileName ? "Choose another CSV" : "Choose CSV file"}
                </button>
                {fileName && <p className="mt-2 truncate text-xs text-neutral-400">{fileName}</p>}
              </div>
              <div className="rounded-2xl border border-neutral-800 bg-neutral-950 p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">2 · Photos (optional)</p>
                <input ref={imgInput} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { onImages(e.target.files); e.target.value = ""; }} />
                <button
                  type="button"
                  onClick={() => imgInput.current?.click()}
                  disabled={busy !== ""}
                  className="mt-2 inline-flex items-center gap-2 rounded-full border border-neutral-700 bg-neutral-900 px-4 py-2 text-xs font-medium text-neutral-200 hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50"
                >
                  <ImagePlus className="h-4 w-4" />
                  Choose photos
                </button>
                <p className="mt-2 text-xs text-neutral-400">
                  {images.size > 0 ? `${images.size} photo${images.size === 1 ? "" : "s"} selected` : "Select every photo named in the image_file column."}
                </p>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-500">
              <button
                type="button"
                onClick={() => void exportCurrent()}
                disabled={busy !== ""}
                className="inline-flex items-center gap-1.5 text-amber-300 hover:underline disabled:opacity-50"
              >
                {busy === "exporting" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                Download the current menu as CSV
              </button>
              <span>Edit it in Excel or Google Sheets and upload it again.</span>
            </div>

            {/* Step 3: preview */}
            {parsed && (
              <div className="mt-5 space-y-3">
                {parsed.errors.length > 0 && (
                  <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
                    <p className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="h-4 w-4" /> Fix {parsed.errors.length} problem{parsed.errors.length === 1 ? "" : "s"} in the file, then choose it again:
                    </p>
                    <ul className="mt-2 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5">
                      {parsed.errors.map((e, i) => (
                        <li key={i}>
                          Line {e.line}
                          {e.name ? ` (${e.name})` : ""}: {e.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {parsed.errors.length === 0 && (
                  <>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {[
                        ["New items", created],
                        ["Updated items", updated],
                        ["Photos to upload", toUpload],
                        ["Items not in file", notInFile.length],
                      ].map(([label, n]) => (
                        <div key={label as string} className="rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2.5">
                          <p className="text-lg font-semibold tracking-tight text-foreground">{n}</p>
                          <p className="text-[11px] uppercase tracking-wider text-neutral-500">{label}</p>
                        </div>
                      ))}
                    </div>

                    <div className="max-h-56 overflow-y-auto rounded-2xl border border-neutral-800">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-neutral-950 text-[11px] uppercase tracking-wider text-neutral-500">
                          <tr>
                            <th className="px-3 py-2">Item</th>
                            <th className="px-3 py-2">What happens</th>
                            <th className="hidden px-3 py-2 sm:table-cell">Prices</th>
                            <th className="px-3 py-2">Photo</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-800">
                          {plan.map((p) => (
                            <tr key={p.item.slug}>
                              <td className="px-3 py-2 text-neutral-100">
                                {p.item.name}
                                <span className="ml-1.5 text-neutral-500">{cap(p.item.category)}</span>
                              </td>
                              <td className="px-3 py-2">
                                <span className={p.action === "create" ? "text-emerald-300" : "text-sky-300"}>{p.action === "create" ? "New" : "Update"}</span>
                                {p.item.status !== "active" && <span className="ml-1.5 text-amber-300">{p.item.status.replace("_", " ")}</span>}
                              </td>
                              <td className="hidden px-3 py-2 text-neutral-400 sm:table-cell">
                                {p.item.options.map((o) => `${o.label ? o.label + " " : ""}₹${o.priceInr}`).join(" · ")}
                              </td>
                              <td className="px-3 py-2">
                                {p.image.kind === "upload" && <span className="text-emerald-300">Upload</span>}
                                {p.image.kind === "keep" && <span className="text-neutral-400">Keep</span>}
                                {p.image.kind === "none" && <span className="text-neutral-600">None</span>}
                                {p.image.kind === "missing" && <span className="text-amber-300">Not selected</span>}
                                {p.optionImages.some((i) => i.kind !== "none") && (
                                  <span className="ml-1.5 text-neutral-500">
                                    + {p.optionImages.filter((i) => i.kind !== "none").length} variant
                                    {p.optionImages.filter((i) => i.kind !== "none").length === 1 ? "" : "s"}
                                    {p.optionImages.some((i) => i.kind === "missing") && <span className="text-amber-300"> (some not selected)</span>}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {missing.length > 0 && (
                      <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        {missing.length} photo{missing.length === 1 ? " is" : "s are"} named in the file but not selected ({missing.slice(0, 3).map((m) => m.file).join(", ")}
                        {missing.length > 3 ? "…" : ""}). Those items or variants will be saved without that photo. Choose the photos above to include them.
                      </p>
                    )}
                    {!variantPhotosSupported && variantPhotoCount > 0 && (
                      <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        The file has variant photos, but the database cannot store them yet. Run migration 031 in Supabase first, or import now and the variant photos will be skipped.
                      </p>
                    )}
                    {parsed.warnings.length > 0 && (
                      <details className="rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-neutral-400">
                        <summary className="cursor-pointer text-neutral-300">{parsed.warnings.length} note{parsed.warnings.length === 1 ? "" : "s"} about the file</summary>
                        <ul className="mt-1 list-disc space-y-0.5 pl-5">
                          {parsed.warnings.map((w, i) => (
                            <li key={i}>
                              Line {w.line} ({w.name}): {w.message}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}

                    {notInFile.length > 0 && (
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2.5 text-xs text-neutral-300">
                        <input type="checkbox" checked={hideOthers} onChange={(e) => setHideOthers(e.target.checked)} className="mt-0.5 h-4 w-4 accent-amber-400" />
                        <span>
                          Hide the {notInFile.length} item{notInFile.length === 1 ? "" : "s"} that {notInFile.length === 1 ? "is" : "are"} saved in the menu but not in this file
                          <span className="block text-neutral-500">
                            {notInFile.slice(0, 6).map((p) => p.name).join(", ")}
                            {notInFile.length > 6 ? "…" : ""}. Use this when the file is your complete menu. Hidden items can be shown again any time.
                          </span>
                        </span>
                      </label>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-neutral-400">{busy === "importing" ? progress : ""}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={busy === "importing"}
                  className="rounded-full border border-neutral-700 px-4 py-2 text-xs font-medium text-neutral-300 hover:text-neutral-100 disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void runImport()}
                  disabled={!canImport}
                  className="inline-flex items-center gap-2 rounded-full bg-[#ebb976] px-5 py-2 text-xs font-semibold text-[#1c1733] hover:bg-[#f2c98a] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {busy === "importing" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {parsed && parsed.errors.length === 0 && plan.length > 0 ? `Import ${plan.length} item${plan.length === 1 ? "" : "s"}` : "Import"}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </ModalBackdrop>
  );
}
