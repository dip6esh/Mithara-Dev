import { Check } from "lucide-react";
import { returnStepsOf, type ReturnCase } from "../../lib/returns";

/**
 * The return's OWN progress line:  Return recorded → Item collected → Back at the store → Refund paid.
 * Always titled "Return progress" so it is never read as the order's progress (Received → Paid → Ready → Handed over),
 * which stays true and finished once the order has been handed over.
 * `tone="dark"` is for the dark order window, `"light"` for the Returns page.
 */
export function ReturnProgress({ c, tone }: { c: ReturnCase; tone: "dark" | "light" }) {
  if (c.status === "cancelled") return null;
  const steps = returnStepsOf(c);
  const firstOpen = steps.findIndex((s) => !s.done);
  const dark = tone === "dark";
  return (
    <div className="mt-2">
      <p className={`mb-1.5 text-[10px] font-semibold uppercase tracking-wider ${dark ? "text-neutral-500" : "text-muted-foreground"}`}>
        Return progress
      </p>
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-1">
        {steps.map((s, i) => {
          const current = i === firstOpen;
          return (
            <li key={s.label} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden="true" className={dark ? "text-neutral-700" : "text-border"}>›</span>}
              <span
                title={[s.who, s.at ? new Date(s.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : ""].filter(Boolean).join(" · ") || undefined}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  s.done
                    ? dark
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-emerald-500/15 text-emerald-700"
                    : current
                      ? dark
                        ? "bg-neutral-700 text-neutral-100"
                        : "bg-foreground/10 text-foreground"
                      : dark
                        ? "bg-neutral-800 text-neutral-500"
                        : "bg-muted text-muted-foreground"
                }`}
              >
                {s.done && <Check className="h-3 w-3" strokeWidth={3} />}
                {s.label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
