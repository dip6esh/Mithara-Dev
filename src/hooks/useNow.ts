import { useEffect, useState } from "react";

/**
 * A clock for screens that show "Ready in ~12 min" / "Delayed by 3 min".
 * It ticks every `everyMs`, and ALSO updates at the exact moment the next promised ready time passes, so a card
 * flips to "Delayed by 1 min" the second its time ends instead of up to 30 s later (and in step with the
 * late-order alert). Pass every order's ready_by (null / undefined are ignored).
 */
export function useNow(readyBys: ReadonlyArray<string | null | undefined>, everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);

  // A ready time was just set or changed: bring the clock up to date at once, so "Ready in ~10 min" / "Delayed by"
  // is worked out against the real time now and not against the last tick (up to 30 s ago).
  const key = readyBys.map((r) => r ?? "").join("|");
  useEffect(() => {
    setNow(Date.now());
  }, [key]);

  // The nearest ready time that is still in the future (0 = none).
  const current = Date.now();
  let next = 0;
  for (const r of readyBys) {
    if (!r) continue;
    const ms = new Date(r).getTime();
    if (ms > current && (next === 0 || ms < next)) next = ms;
  }

  useEffect(() => {
    if (next === 0) return;
    // +250 ms so the clock is safely past the ready time when it re-draws. setTimeout cannot wait longer than ~24 days.
    const wait = Math.min(Math.max(next - Date.now() + 250, 0), 2_000_000_000);
    const t = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(t);
  }, [next, now]);

  return now;
}
