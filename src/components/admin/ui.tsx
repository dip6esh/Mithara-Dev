import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";

/**
 * Shared building blocks for every admin page, so all tabs look and read like one family.
 *
 *   - Page title  = the sidebar label, same size on every page.
 *   - Buttons     = indigo pill (main action), outlined pill (everything else), rose outline (destructive).
 *   - Status      = gold needs action, indigo in progress, emerald done / paid, rose problem, grey neutral.
 *   - Copy        = sentence case, plain words. Empty: "No X yet". Loading: "Loading…".
 *   - Words       = rider, handed over, preparing.
 */

export const PAGE_TITLE = "font-serif text-2xl font-bold tracking-tight text-foreground sm:text-3xl";

export const LOADING_TEXT = "Loading…";

const BTN_BASE =
  "inline-flex items-center justify-center gap-1.5 rounded-full text-xs whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-60";

export const btn = {
  /** The one main action on a page or dialog. */
  primary: `${BTN_BASE} bg-[#282345] px-4 py-2.5 font-semibold text-white hover:bg-[#1c1733]`,
  /** Same, for tight spots such as table rows. */
  primarySm: `${BTN_BASE} bg-[#282345] px-3 py-1.5 font-semibold text-white hover:bg-[#1c1733]`,
  /** Everything else: refresh, export, cancel, open. */
  secondary: `${BTN_BASE} border border-border bg-card px-4 py-2.5 font-medium text-foreground shadow-sm hover:border-[#d39c54]`,
  secondarySm: `${BTN_BASE} border border-border bg-card px-3 py-1.5 font-medium text-foreground hover:border-[#d39c54]`,
  /** Big tap targets for riders using the Deliveries screen on a phone. */
  primaryLg: `${BTN_BASE} h-11 bg-[#282345] px-4 text-sm font-semibold text-white hover:bg-[#1c1733]`,
  secondaryLg: `${BTN_BASE} h-11 border border-[#282345] bg-card px-4 text-sm font-semibold text-[#282345] hover:bg-[#282345]/5`,
  ghostLg: `${BTN_BASE} h-11 border border-border px-4 text-sm font-semibold text-muted-foreground hover:bg-muted`,
  /** Cancel / delete / refund. */
  danger: `${BTN_BASE} border border-rose-500/40 bg-card px-4 py-2.5 font-semibold text-rose-700 hover:bg-rose-500/10`,
} as const;

/** Title row of an admin page: title (= sidebar label), optional one-line subtitle, actions on the right. */
export function PageHeader({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 lg:shrink-0">
      <div className="min-w-0">
        <h1 className={PAGE_TITLE}>{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
      </div>
      {children ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{children}</div> : null}
    </div>
  );
}

/** Icon-only refresh, the same on every page. */
export function RefreshButton({ onClick, loading }: { onClick: () => void; loading?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      aria-label="Refresh"
      title="Refresh"
      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm transition-colors hover:border-[#d39c54] disabled:opacity-60"
    >
      <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
    </button>
  );
}

export type Tone = "attention" | "progress" | "done" | "problem" | "neutral";

const TONE: Record<Tone, string> = {
  attention: "bg-[#d39c54]/15 text-[#9a6420]",
  progress: "bg-[#282345]/10 text-[#282345]",
  done: "bg-emerald-500/10 text-emerald-700",
  problem: "bg-rose-500/10 text-rose-600",
  neutral: "bg-secondary text-muted-foreground",
};

/** Small pill for a status or a count. The colour always means the same thing (see top of file). */
export function StatusChip({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[tone]}`}>
      {children}
    </span>
  );
}

/** One quiet line for "nothing here". */
export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="py-10 text-center text-sm text-muted-foreground">{children}</p>;
}
