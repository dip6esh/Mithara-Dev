import { formatINR, parsePricing } from "../../lib/enquiry";

/** Price on an admin menu card: a short range, plus one tile per size on large cards. */
export function CardPrice({ label, compact }: { label: string | null | undefined; compact: boolean }) {
  const { tiered, options } = parsePricing(label || "");
  const amounts = options.map((o) => o.amount).filter((n): n is number => typeof n === "number" && n > 0);

  // Price text that cannot be read as numbers is shown as it was typed.
  if (amounts.length !== options.length) {
    return <p className="mt-1 truncate text-sm font-semibold text-foreground">{label || "No price"}</p>;
  }

  const low = Math.min(...amounts);
  const high = Math.max(...amounts);
  return (
    <div className="mt-1">
      <p className={`font-bold tabular-nums text-foreground ${compact ? "text-sm" : "text-base"}`}>
        {low === high ? formatINR(low) : `${formatINR(low)} – ${formatINR(high)}`}
        {tiered && compact && <span className="ml-1.5 text-[11px] font-medium text-muted-foreground">{options.length} sizes</span>}
      </p>
      {tiered && !compact && (
        <ul className="mt-2 grid grid-cols-2 gap-1.5">
          {options.map((o) => (
            <li key={o.id} className="flex justify-between gap-2 rounded-lg border border-border px-2.5 py-1.5 text-xs">
              <span className="truncate text-muted-foreground">{o.label}</span>
              <span className="font-semibold tabular-nums text-foreground">{formatINR(o.amount as number)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One short price for a list row: "₹400" or "₹700 – ₹1,800". */
export function priceRange(label: string | null | undefined): string {
  const amounts = parsePricing(label || "").options.map((o) => o.amount).filter((n): n is number => typeof n === "number" && n > 0);
  if (amounts.length === 0) return label || "";
  const low = Math.min(...amounts);
  const high = Math.max(...amounts);
  return low === high ? formatINR(low) : `${formatINR(low)} – ${formatINR(high)}`;
}
