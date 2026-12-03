import { useEffect, useState } from "react";
import { Globe, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { unwrapSetting } from "../../lib/settings";

/**
 * Which menu the public website shows: the one written in its code ("builtin", the default) or the live one
 * managed on this page ("database"). Switching is deliberate: import or check the menu first, then switch.
 */
export function MenuSourceSwitch({
  liveCounts,
}: {
  /** Items that would show on the website, per category (status Active or Sold out). */
  liveCounts: { kunafa: number; baklava: number };
}) {
  const [source, setSource] = useState<"builtin" | "database" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const { data } = await supabase.from("site_settings").select("value").eq("key", "menu_source").maybeSingle();
    setSource(data && unwrapSetting(data.value) === "database" ? "database" : "builtin");
  };
  useEffect(() => {
    void load();
  }, []);

  const change = async (next: "builtin" | "database") => {
    setSaving(true);
    const { error } = await supabase.from("site_settings").upsert({ key: "menu_source", value: next }, { onConflict: "key" });
    setSaving(false);
    if (error) {
      toast.error(error.message || "Could not change the website menu");
      return;
    }
    setSource(next);
    setConfirming(false);
    toast.success(next === "database" ? "The website now shows this menu." : "The website is back on the built-in menu.");
  };

  if (source === null) return null;
  const live = source === "database";
  const empty = liveCounts.kunafa === 0 || liveCounts.baklava === 0;

  return (
    <div
      className={`rounded-2xl border p-4 shadow-sm ${live ? "border-emerald-500/30 bg-emerald-500/10" : "border-amber-500/30 bg-amber-500/10"}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Globe className={`mt-0.5 h-5 w-5 shrink-0 ${live ? "text-emerald-400" : "text-amber-300"}`} />
          <div>
            <p className="text-sm font-semibold text-neutral-100">
              {live ? "The website shows this menu" : "The website is still showing its built-in menu"}
            </p>
            <p className="mt-0.5 text-xs text-neutral-400">
              {live
                ? "Changes you make here (items, photos, prices, sold out) appear on the website within a few seconds."
                : "Edits and imports here are saved, but customers will not see them until you switch the website to this menu."}
            </p>
          </div>
        </div>

        {!confirming ? (
          <button
            type="button"
            onClick={() => (live ? void change("builtin") : setConfirming(true))}
            disabled={saving}
            className="shrink-0 rounded-full border border-neutral-700 bg-neutral-900 px-4 py-2 text-xs font-semibold text-neutral-200 hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : live ? "Switch back to built-in menu" : "Switch website to this menu"}
          </button>
        ) : (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span className="text-xs text-neutral-300">
              Kunafa {liveCounts.kunafa} · Baklava {liveCounts.baklava} items will show.
            </span>
            <button
              type="button"
              onClick={() => void change("database")}
              disabled={saving || empty}
              className="rounded-full bg-emerald-500 px-4 py-2 text-xs font-semibold text-emerald-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {saving ? "Switching…" : "Yes, switch"}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded-full border border-neutral-700 px-4 py-2 text-xs font-medium text-neutral-300 hover:text-neutral-100"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
      {confirming && empty && (
        <p className="mt-2 text-xs text-rose-300">
          Kunafa or Baklava has no live items yet. Import the menu CSV first so the website page is not left empty.
        </p>
      )}
    </div>
  );
}
