import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { CountUp } from "./CountUp";
import { IconTile } from "./ui";

/**
 * Metric tile shared by the admin dashboard and the customer dashboard.
 * Default: flat white card, small label with a plain icon, big number, one grey line.
 * `rich` (admin dashboard): round cream icon tile on the left, bold label, extra-bold number, arrow when it links.
 * `featured` (with `rich`): the deep-indigo highlight card used for the one number to look at first.
 * `tone` is still accepted so existing callers keep compiling.
 */
export function StatCard({
  icon: Icon,
  label,
  value,
  prefix,
  sub,
  to,
  rich,
  featured,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  prefix?: string;
  sub?: React.ReactNode;
  tone?: "indigo" | "gold" | "green" | "rose";
  to?: string;
  rich?: boolean;
  featured?: boolean;
}) {
  const body = rich ? (
    <div
      className={`${to ? "adm-card" : ""} relative flex h-full items-center gap-4 rounded-2xl border p-4 sm:p-5 ${
        featured ? "border-[#282345] bg-[#282345] text-white" : "border-border bg-card"
      }`}
    >
      <span
        className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
          featured ? "bg-white/10 text-[#ebb976]" : "bg-[#d39c54]/15 text-[#a8691d]"
        } [&>svg]:[stroke-width:1.75]`}
        aria-hidden="true"
      >
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className={`text-[13px] font-medium ${featured ? "text-white/75" : "text-muted-foreground"}`}>{label}</p>
        <p className={`mt-0.5 text-2xl font-bold tracking-tight tabular-nums sm:text-[28px] ${featured ? "text-white" : "text-foreground"}`}>
          <CountUp value={value} prefix={prefix} />
        </p>
        {sub != null && sub !== false && (
          <p className={`mt-0.5 text-[13px] ${featured ? "text-white/70" : "text-muted-foreground"}`}>{sub}</p>
        )}
      </div>
      {to && <ChevronRight className={`h-4 w-4 shrink-0 ${featured ? "text-white/60" : "text-muted-foreground"}`} aria-hidden="true" />}
    </div>
  ) : (
    <div className={`${to ? "adm-card" : ""} h-full rounded-2xl border border-border bg-card p-4 sm:p-5`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground/70" />
      </div>
      <p className="mt-3 text-2xl font-bold tracking-tight text-foreground tabular-nums sm:text-[28px]">
        <CountUp value={value} prefix={prefix} />
      </p>
      {sub != null && sub !== false && <p className="mt-1.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
  return to ? (
    <Link to={to} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

// Re-exported so pages can import the tile next to the card.
export { IconTile };
