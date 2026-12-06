import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Timer, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { playLateOrderSound } from "../../lib/orderSound";
import { EXTEND_PRESETS, formatPrepTime } from "../../lib/kitchen";

type LateRow = { id: string; order_number: string; customer_name: string | null; ready_by: string; kitchen_status: string | null };

/** ready_by already announced for each order. A new time (after +5 / +10 / +15) is a new promise, so it can alert again. */
const announced = new Map<string, string>();
/** Orders that already have a toast on screen, so it can be removed once the order is ready or its time was extended. */
const onScreen = new Set<string>();
/** false until the first check has run: opening the app never plays a sound for orders that were already late. */
let firstCheckDone = false;

const toastId = (orderId: string) => `late-${orderId}`;
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });

/** The toast: which order, when it was due, and one-tap "needs this much longer" buttons (each counts from now). */
function LateToast({ row, tid }: { row: LateRow; tid: string }) {
  const [busy, setBusy] = useState(false);

  const extend = async (minutes: number) => {
    setBusy(true);
    const nowMs = Date.now();
    const { data, error } = await supabase
      .from("orders")
      // ready_by is sent explicitly: the database only recalculates it when the minutes differ from before.
      .update({ prep_minutes: minutes, ready_by: new Date(nowMs + minutes * 60_000).toISOString(), updated_at: new Date(nowMs).toISOString() })
      .eq("id", row.id)
      .eq("status", "new")
      .select("id");
    if (error || !data || data.length === 0) {
      setBusy(false);
      toast.error(error?.message || "Could not change the time. The order may have just been handed over.");
      return;
    }
    onScreen.delete(row.id);
    toast.dismiss(tid);
    toast.success(`#${row.order_number}: ready in ~${formatPrepTime(minutes)}`, { duration: 4000 });
  };

  return (
    <div className="admin-theme w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-4 text-foreground shadow-xl">
      <div className="flex items-start gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-500/10 text-rose-600" aria-hidden="true">
          <Timer className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">#{row.order_number} is running late</p>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            {row.customer_name ? `${row.customer_name} · ` : ""}was due {clock(row.ready_by)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            onScreen.delete(row.id);
            toast.dismiss(tid);
          }}
          aria-label="Dismiss"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
        <span className="mr-1 text-xs font-semibold text-foreground">Needs longer?</span>
        {EXTEND_PRESETS.map((m) => (
          <button
            key={m}
            type="button"
            disabled={busy}
            onClick={() => void extend(m)}
            className="rounded-full border border-border bg-card px-3 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
          >
            +{m} min
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Invisible watcher mounted once in the admin shell. When an accepted order passes its promised ready time
 * (and the kitchen has not marked it ready), it plays ONE soft sound and shows a toast that does not block the
 * screen, with +5 / +10 / +15 min buttons. It alerts again only if the new time also passes. The red
 * "Delayed by" badge stays on the cards whether or not anyone reacts to the toast.
 * There is no grace period: it is late the moment the ready time passes. It wakes up at that exact moment (a timer
 * set for the next promised time), and also checks on every order change (Supabase Realtime), when the tab comes
 * back into view, and every 30 s as a fallback. Before migration 027 the query errors and there are no alerts.
 */
export function LateOrderWatcher() {
  useEffect(() => {
    let alive = true;

    let exact: ReturnType<typeof setTimeout> | undefined;

    const check = async () => {
      // Every open order that has a promised time. Late = the time has passed: the same moment the cards say "Delayed by".
      const { data, error } = await supabase
        .from("orders")
        .select("id, order_number, customer_name, ready_by, kitchen_status")
        .eq("status", "new")
        .not("ready_by", "is", null)
        .limit(300);
      if (!alive || error || !data) return;

      const nowMs = Date.now();
      const open = (data as LateRow[]).filter((r) => r.kitchen_status !== "ready");
      const late = open.filter((r) => new Date(r.ready_by).getTime() < nowMs);

      // Wake up at the exact moment the next promised time passes, so the toast arrives on time (not up to 30 s later).
      if (exact) clearTimeout(exact);
      const upcoming = open.map((r) => new Date(r.ready_by).getTime()).filter((t) => t >= nowMs);
      if (upcoming.length > 0) {
        const wait = Math.min(Math.min(...upcoming) - nowMs + 300, 2_000_000_000);
        exact = setTimeout(() => void check(), wait);
      }
      const lateIds = new Set(late.map((r) => r.id));

      // Ready, handed over, or given more time (possibly on another device): take its toast away.
      for (const id of [...onScreen]) {
        if (!lateIds.has(id)) {
          toast.dismiss(toastId(id));
          onScreen.delete(id);
        }
      }

      const fresh = late.filter((r) => announced.get(r.id) !== r.ready_by);
      late.forEach((r) => announced.set(r.id, r.ready_by));
      if (!firstCheckDone) {
        firstCheckDone = true;
        return;
      }
      if (fresh.length === 0) return;

      playLateOrderSound();
      if (fresh.length <= 3) {
        fresh.forEach((r) => {
          onScreen.add(r.id);
          toast.custom((tid) => <LateToast row={r} tid={String(tid)} />, { id: toastId(r.id), duration: Infinity });
        });
      } else {
        toast.warning(`${fresh.length} orders are running late`, {
          description: "Open the Kitchen board to give them a new time.",
          duration: 15000,
        });
      }
    };

    void check();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void check(), 600);
    };
    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel(`admin-late-orders-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, soon)
        .subscribe();
    } catch {
      /* polling below still keeps it current */
    }
    const poll = setInterval(() => void check(), 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      if (exact) clearTimeout(exact);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  return null;
}
