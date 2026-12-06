import { useState } from "react";
import { MAX_PREP_MIN, PREP_PRESETS, formatPrepTime, toPrepMinutes, type PrepUnit } from "../../lib/kitchen";

/**
 * Preparation-time chooser shared by the new-order pop-up and the Kitchen board's accept / change-time box:
 * quick buttons (10 min ... 2 h) plus a typed value in minutes or hours. A typed value wins over a quick button;
 * clearing the box goes back to the chosen button. Reports whole minutes, or null while nothing valid is chosen.
 */
export function PrepTimePicker({
  value,
  onChange,
  compact = false,
}: {
  value: number | null;
  onChange: (minutes: number | null) => void;
  compact?: boolean;
}) {
  const [picked, setPicked] = useState<number | null>(value);
  const [custom, setCustom] = useState("");
  const [unit, setUnit] = useState<PrepUnit>("min");

  const typed = custom.trim() === "" ? null : Number(custom);
  const customMinutes = typed === null ? null : toPrepMinutes(typed, unit);
  const customInvalid = typed !== null && customMinutes === null;

  const report = (nextPicked: number | null, nextCustom: string, nextUnit: PrepUnit) => {
    const t = nextCustom.trim() === "" ? null : Number(nextCustom);
    onChange(t === null ? nextPicked : toPrepMinutes(t, nextUnit));
  };

  return (
    <div>
      <div className="grid grid-cols-4 gap-2">
        {PREP_PRESETS.map((m) => {
          const on = typed === null && picked === m;
          return (
            <button
              key={m}
              type="button"
              onClick={() => {
                setPicked(m);
                setCustom("");
                report(m, "", unit);
              }}
              className={`rounded-full border px-2 font-semibold transition-colors ${compact ? "py-1.5 text-xs" : "py-2.5 text-sm"} ${
                on
                  ? "border-[#282345] bg-[#282345] text-white"
                  : "border-border bg-card text-foreground hover:bg-secondary"
              }`}
            >
              {formatPrepTime(m)}
            </button>
          );
        })}
      </div>

      <div className={`flex items-center gap-3 ${compact ? "mt-2.5" : "mt-4"}`}>
        <span className="h-px flex-1 bg-border" />
        <span className="text-xs font-medium text-muted-foreground">or type a time</span>
        <span className="h-px flex-1 bg-border" />
      </div>

      <div className={`flex gap-2 ${compact ? "mt-2" : "mt-3"}`}>
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          value={custom}
          onChange={(e) => {
            setCustom(e.target.value);
            report(picked, e.target.value, unit);
          }}
          placeholder={unit === "hr" ? "e.g. 1.5" : "e.g. 25"}
          aria-label="Preparation time"
          className={`min-w-0 flex-1 rounded-xl border border-border bg-card px-4 text-sm text-foreground outline-none focus:border-[#282345] ${
            compact ? "py-2" : "py-2.5"
          }`}
        />
        <div className="inline-flex overflow-hidden rounded-xl border border-border" role="group" aria-label="Unit">
          {(["min", "hr"] as const).map((u) => (
            <button
              key={u}
              type="button"
              onClick={() => {
                setUnit(u);
                report(picked, custom, u);
              }}
              aria-pressed={unit === u}
              className={`px-3.5 text-sm font-semibold transition-colors ${
                unit === u ? "bg-[#282345] text-white" : "bg-card text-muted-foreground hover:bg-secondary"
              }`}
            >
              {u === "min" ? "Minutes" : "Hours"}
            </button>
          ))}
        </div>
      </div>

      {customInvalid && (
        <p className="mt-2 text-sm text-rose-600" aria-live="polite">
          Enter a time between 1 minute and {MAX_PREP_MIN / 60} hours.
        </p>
      )}
    </div>
  );
}
