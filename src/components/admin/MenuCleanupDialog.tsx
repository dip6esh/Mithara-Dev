import { useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { ModalBackdrop } from "../ModalBackdrop";
import { MENU_IMAGE_BUCKET, menuImagePath, removeUnusedMenuImages } from "../../lib/menuImages";

type StoredFile = { path: string; size: number; createdAt: number };
const ONE_HOUR = 60 * 60 * 1000;
const mb = (bytes: number) => (bytes / 1048576).toFixed(1);

/** Every file in the menu photo bucket, folders included. */
async function listAll(): Promise<StoredFile[]> {
  const out: StoredFile[] = [];
  const queue = [""];
  while (queue.length) {
    const folder = queue.shift()!;
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await supabase.storage.from(MENU_IMAGE_BUCKET).list(folder, { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw error;
      if (!data || data.length === 0) break;
      for (const e of data) {
        const path = folder ? `${folder}/${e.name}` : e.name;
        if (e.id === null) queue.push(path);
        else out.push({ path, size: Number(e.metadata?.size ?? 0), createdAt: Date.parse(e.created_at ?? "") || 0 });
      }
      if (data.length < 100) break;
    }
  }
  return out;
}

/** Two one-off tidy-ups: items deleted the old way, and photo files that no item uses any more. */
export function MenuCleanupDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [oldCount, setOldCount] = useState<number | null>(null);
  const [busy, setBusy] = useState<"" | "purge" | "scan" | "delete">("");
  const [unused, setUnused] = useState<StoredFile[] | null>(null);

  const loadOld = async () => {
    const { count, error } = await supabase.from("products").select("id", { count: "exact", head: true }).eq("status", "deleted");
    setOldCount(error ? 0 : (count ?? 0));
  };
  useEffect(() => {
    void loadOld();
  }, []);

  const purge = async () => {
    setBusy("purge");
    try {
      const { data, error } = await supabase.rpc("purge_deleted_menu_items");
      if (error) throw new Error(/could not find the function|schema cache|does not exist/i.test(error.message) ? "Not set up yet. Run migration 034_delete_menu_items_for_good.sql in Supabase." : error.message);
      const res = data as { items?: number; photos?: string[] };
      const removed = await removeUnusedMenuImages(res.photos ?? []);
      toast.success(`Removed ${res.items ?? 0} deleted item(s)${removed ? ` and ${removed} photo(s)` : ""}`);
      await loadOld();
      onDone();
    } catch (e) {
      toast.error((e as { message?: string })?.message || "Could not remove the deleted items");
    } finally {
      setBusy("");
    }
  };

  const scan = async () => {
    setBusy("scan");
    try {
      const [files, prods, vars] = await Promise.all([
        listAll(),
        supabase.from("products").select("image_url"),
        supabase.from("product_variants").select("image_url"),
      ]);
      if (prods.error) throw prods.error;
      if (vars.error) throw vars.error;
      const used = new Set<string>();
      for (const r of [...(prods.data ?? []), ...(vars.data ?? [])] as { image_url: string | null }[]) {
        const p = menuImagePath(r.image_url);
        if (p) used.add(p);
      }
      // A photo uploaded in the last hour may belong to an item that is still being edited, so it is left alone.
      const cutoff = Date.now() - ONE_HOUR;
      setUnused(files.filter((f) => !used.has(f.path) && f.createdAt < cutoff));
    } catch (e) {
      toast.error((e as { message?: string })?.message || "Could not check the photos");
    } finally {
      setBusy("");
    }
  };

  const deleteUnused = async () => {
    if (!unused || unused.length === 0) return;
    setBusy("delete");
    try {
      let removed = 0;
      for (let i = 0; i < unused.length; i += 100) {
        const chunk = unused.slice(i, i + 100).map((f) => f.path);
        const { error } = await supabase.storage.from(MENU_IMAGE_BUCKET).remove(chunk);
        if (error) throw error;
        removed += chunk.length;
      }
      toast.success(`Removed ${removed} unused photo(s)`);
      setUnused([]);
    } catch (e) {
      toast.error((e as { message?: string })?.message || "Could not remove the photos");
    } finally {
      setBusy("");
    }
  };

  const totalBytes = (unused ?? []).reduce((n, f) => n + f.size, 0);

  return (
    <ModalBackdrop onClose={() => (busy ? undefined : onClose())}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cleanup-title"
        className="adm-modal relative max-h-[90vh] w-full max-w-lg overflow-y-auto admin-theme rounded-2xl border border-border bg-card p-6 text-foreground shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="cleanup-title" className="text-lg font-semibold tracking-tight text-foreground">
            Clean up the menu
          </h2>
          <button type="button" onClick={onClose} disabled={!!busy} aria-label="Close" className="-mr-2 -mt-1 rounded-lg p-2 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <section className="mt-4 rounded-2xl border border-neutral-800 bg-neutral-950/40 p-4">
          <h3 className="text-sm font-semibold text-neutral-100">Items deleted the old way</h3>
          <p className="mt-1 text-xs text-neutral-400">
            Before, deleting only hid an item and kept its row and photos. This removes those leftovers for good. Past orders and invoices are not affected.
          </p>
          <button
            type="button"
            onClick={() => void purge()}
            disabled={!!busy || !oldCount}
            className="mt-3 inline-flex items-center gap-2 rounded-xl bg-rose-500 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === "purge" && <Loader2 className="h-4 w-4 animate-spin" />}
            {oldCount === null ? "Checking…" : oldCount === 0 ? "Nothing to remove" : `Remove ${oldCount} item${oldCount === 1 ? "" : "s"} for good`}
          </button>
        </section>

        <section className="mt-4 rounded-2xl border border-neutral-800 bg-neutral-950/40 p-4">
          <h3 className="text-sm font-semibold text-neutral-100">Photos nothing uses</h3>
          <p className="mt-1 text-xs text-neutral-400">Finds photo files that no item or variant points to (photos from the last hour are skipped).</p>
          {unused === null ? (
            <button
              type="button"
              onClick={() => void scan()}
              disabled={!!busy}
              className="mt-3 inline-flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-secondary disabled:opacity-60"
            >
              {busy === "scan" && <Loader2 className="h-4 w-4 animate-spin" />}
              Check photos
            </button>
          ) : unused.length === 0 ? (
            <p className="mt-3 text-sm text-neutral-300">No unused photos found.</p>
          ) : (
            <div className="mt-3">
              <p className="text-sm text-neutral-200">
                {unused.length} unused photo{unused.length === 1 ? "" : "s"} · {mb(totalBytes)} MB
              </p>
              <button
                type="button"
                onClick={() => void deleteUnused()}
                disabled={!!busy}
                className="mt-2 inline-flex items-center gap-2 rounded-xl bg-rose-500 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-400 disabled:opacity-60"
              >
                {busy === "delete" && <Loader2 className="h-4 w-4 animate-spin" />}
                Delete {unused.length} photo{unused.length === 1 ? "" : "s"}
              </button>
            </div>
          )}
        </section>
      </div>
    </ModalBackdrop>
  );
}
