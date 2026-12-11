import { Link } from "@tanstack/react-router";

export type TabPillItem = {
  /** The ?tab= value this pill opens. */
  value: string;
  /** Opens a different page instead of ?tab= on this one (used where one area is made of several pages, e.g. Payments). */
  to?: string;
  label: string;
  /** The live number on the pill. Leave out for lists where a number means nothing (e.g. History). */
  count?: number | string;
  /** Green number while it is above zero: "this is ready for someone to take". */
  readyTone?: boolean;
  /** Amber number while it is above zero: "someone has to act on these". */
  alertTone?: boolean;
  /** Only shown while it has something in it (or while it is the open one). */
  hideIfEmpty?: boolean;
};

/**
 * The one row of list pills used by every admin page that has several lists
 * (Orders, Returns, Deliveries). The sidebar has no sub-menus any more, so this row is how you move between lists,
 * and the numbers on it are the live counts. The chosen list lives in the address (?tab=...), so the Back button,
 * bookmarks and shared links all agree.
 */
export function TabPills({
  to,
  tabs,
  active,
  label,
}: {
  /** The page these pills belong to, e.g. "/admin/orders". */
  to: string;
  tabs: TabPillItem[];
  active: string;
  /** Spoken name of the row for screen readers. */
  label: string;
}) {
  return (
    <nav aria-label={label} className="adm-scroll flex max-w-full gap-1 overflow-x-auto rounded-full border border-border bg-card p-1">
      {tabs.map((t) => {
        const on = active === t.value;
        const n = typeof t.count === "number" ? t.count : null;
        if (t.hideIfEmpty && !on && (n === null || n === 0)) return null;
        return (
          <Link
            key={t.value}
            to={(t.to ?? to) as never}
            search={(t.to ? undefined : { tab: t.value }) as never}
            aria-current={on ? "page" : undefined}
            className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold whitespace-nowrap transition-colors ${
              on ? "bg-[#282345] text-white" : "text-muted-foreground hover:bg-secondary hover:text-foreground"
            }`}
          >
            {t.label}
            {t.count !== undefined && (
              <span
                className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold tabular-nums ${
                  t.readyTone && n !== null && n > 0
                    ? "bg-[#059669] text-white"
                    : t.alertTone && n !== null && n > 0
                      ? "bg-[#d39c54] text-[#1c1733]"
                      : on ? "bg-white/15 text-white" : "bg-secondary text-foreground"
                }`}
              >
                {t.count}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
