import { CircleHelp } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, RefreshCw, X } from "lucide-react";

/** Round cream tile that holds a line icon, as on the dashboard cards. */
export function IconTile({ icon: Icon, size = "md" }: { icon: React.ComponentType<{ className?: string }>; size?: "md" | "lg" }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-[#d39c54]/15 text-[#a8691d] [&>svg]:[stroke-width:1.75] ${
        size === "lg" ? "h-12 w-12" : "h-11 w-11"
      }`}
      aria-hidden="true"
    >
      <Icon className="h-5 w-5" />
    </span>
  );
}

/**
 * Shared building blocks for every admin page, so all tabs look and read like one family.
 *
 *   - Page title  = the sidebar label, same size on every page.
 *   - Colour      = one accent (indigo) for actions, the active item and "needs action". Everything else is
 *                   neutral. Red means a problem, green means done. Gold is kept for the brand, not for UI.
 *   - Surfaces    = white card, soft purple shadow, 20px radius. Use <Panel> for a titled block.
 *   - Buttons     = indigo pill (main action), outlined pill (everything else), rose outline (destructive).
 *   - Status      = solid indigo needs action, grey in progress / neutral, emerald done / paid, rose problem.
 *   - Copy        = sentence case, plain words. Empty: "No X yet". Loading: "Loading…".
 *   - Words       = rider, delivered / collected, preparing.
 */

export const PAGE_TITLE = "text-2xl font-bold tracking-tight text-foreground sm:text-[30px]";

/** Title of a panel / card, and the small grey line under it. */
export const PANEL_TITLE = "text-base font-semibold tracking-tight text-foreground sm:text-[17px]";
export const PANEL_SUBTITLE = "mt-0.5 text-[13px] text-muted-foreground";

export const LOADING_TEXT = "Loading…";

const BTN_BASE =
  "inline-flex items-center justify-center gap-1.5 rounded-full text-[13px] whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-60";

export const btn = {
  /** The one main action on a page or dialog. */
  primary: `${BTN_BASE} bg-[#282345] px-4 py-2.5 font-semibold text-white hover:bg-[#1c1733]`,
  /** Same, for tight spots such as table rows. */
  primarySm: `${BTN_BASE} bg-[#282345] px-3 py-1.5 font-semibold text-white hover:bg-[#1c1733]`,
  /** Everything else: refresh, export, cancel, open. */
  secondary: `${BTN_BASE} border border-border bg-card px-4 py-2.5 font-medium text-foreground hover:bg-secondary`,
  secondarySm: `${BTN_BASE} border border-border bg-card px-3 py-1.5 font-medium text-foreground hover:bg-secondary`,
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
  help,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  /** Explanation shown behind a (?) beside the title. */
  help?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 lg:shrink-0">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h1 className={PAGE_TITLE}>{title}</h1>
          {help ? (
            <Popover>
              <PopoverTrigger aria-label={`About ${title}`} className="rounded-full p-1 text-muted-foreground hover:text-foreground">
                <CircleHelp className="h-4.5 w-4.5" />
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 space-y-2 text-sm">
                {help}
              </PopoverContent>
            </Popover>
          ) : null}
        </div>
        <span className="mt-2 block h-[3px] w-10 rounded-full bg-[#d39c54]" aria-hidden="true" />
        {subtitle ? <p className="mt-2 text-sm text-muted-foreground">{subtitle}</p> : null}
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
      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-secondary disabled:opacity-60"
    >
      <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
    </button>
  );
}

export type Tone = "attention" | "progress" | "done" | "problem" | "neutral";

const TONE: Record<Tone, string> = {
  attention: "bg-[#d39c54]/20 text-[#8f5a17]",
  progress: "bg-secondary text-foreground",
  done: "bg-emerald-500/10 text-emerald-700",
  problem: "bg-rose-500/10 text-rose-600",
  neutral: "bg-secondary text-muted-foreground",
};

/** Small pill for a status or a count. The colour always means the same thing (see top of file). */
export function StatusChip({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${TONE[tone]}`}>
      {children}
    </span>
  );
}

/**
 * A titled block: title, one grey line under it, an optional link on the right, then the content.
 * Every dashboard-style section uses this so they all share one anatomy.
 */
export function Panel({
  icon,
  title,
  subtitle,
  badge,
  action,
  className = "",
  children,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle?: ReactNode;
  badge?: ReactNode;
  action?: { to: string; label: string };
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`adm-panel flex flex-col rounded-2xl border border-border bg-card p-4 sm:p-5 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {icon ? <IconTile icon={icon} /> : null}
          <div className="min-w-0">
          <h2 className={`${PANEL_TITLE} flex items-center gap-2`}>
            {title}
            {badge}
          </h2>
          {subtitle ? <p className={PANEL_SUBTITLE}>{subtitle}</p> : null}
          </div>
        </div>
        {action ? (
          <Link
            to={action.to}
            className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold whitespace-nowrap text-[#282345] hover:underline"
          >
            {action.label} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
      <div className="mt-4 flex-1">{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Pop-up cards (order received, order details, confirmations ...). Same family as the dashboard cards:
 * white surface, 1px border, 16px radius, sans-serif, cream icon tile, sentence-case labels, indigo buttons.
 *   <div className={MODAL_CARD + " max-w-lg"}>
 *     <ModalHeader icon={Bell} title="New order received" subtitle="..." onClose={...} />
 *     <div className={MODAL_BODY}>...</div>
 *     <div className={MODAL_FOOTER}>...buttons...</div>
 *   </div>
 * ---------------------------------------------------------------------------------------------- */
export const MODAL_CARD = "admin-theme adm-modal relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-2xl";
export const MODAL_BODY = "min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6";
export const MODAL_FOOTER = "flex flex-col-reverse gap-2 border-t border-border bg-card px-5 py-3.5 sm:flex-row sm:justify-end sm:px-6";
/** Small block inside a pop-up: a white card with a thin border, like the dashboard panels. */
export const MODAL_SECTION = "rounded-xl border border-border bg-card p-4";
/** Small grey label above a group of fields. */
export const MODAL_LABEL = "text-[13px] font-semibold text-foreground";

/** Round icon button that closes a pop-up. */
export function CloseButton({ onClick, label = "Close", children }: { onClick: () => void; label?: string; children?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center rounded-full border border-border bg-card px-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
    >
      {children ?? <X className="h-4 w-4" />}
    </button>
  );
}

/** Top of a pop-up: cream icon tile, title, one grey line, optional chips, close button. */
export function ModalHeader({
  icon,
  title,
  subtitle,
  chips,
  titleId,
  onClose,
  closeLabel,
  closeContent,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: ReactNode;
  subtitle?: ReactNode;
  chips?: ReactNode;
  titleId?: string;
  onClose?: () => void;
  closeLabel?: string;
  closeContent?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3.5 border-b border-border px-5 py-4 sm:px-6">
      {icon ? <IconTile icon={icon} /> : null}
      <div className="min-w-0 flex-1">
        <h2 id={titleId} className="text-lg font-semibold leading-snug tracking-tight text-foreground sm:text-[19px]">
          {title}
        </h2>
        {subtitle ? <p className="mt-0.5 text-[13px] text-muted-foreground">{subtitle}</p> : null}
        {chips ? <div className="mt-2 flex flex-wrap items-center gap-1.5">{chips}</div> : null}
      </div>
      {onClose ? (
        <CloseButton onClick={onClose} label={closeLabel}>
          {closeContent}
        </CloseButton>
      ) : null}
    </div>
  );
}

/** One quiet line for "nothing here". */
export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="py-10 text-center text-sm text-muted-foreground">{children}</p>;
}
