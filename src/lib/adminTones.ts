/**
 * One shared colour language for badges, notices and figures across the admin (except the
 * Kitchen display and Settings, which use colour on purpose to separate their sections).
 *
 *   success  green  paid, handed over, ready, good outcomes
 *   danger   red    late, cancelled, refund due, needs attention now
 *   neutral  grey   everything else: pending, in progress, info, replacement, exchange, demo
 *   brand    gold   accents only (primary buttons, order numbers, active tab), never a status
 *
 * Use these instead of picking amber / sky / violet per page.
 */
export const TONE = {
  success: "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30",
  danger: "bg-rose-500/15 text-rose-300 border border-rose-500/30",
  neutral: "bg-neutral-800/60 text-neutral-300 border border-neutral-700",
  /** Not started or waiting on someone else. */
  muted: "bg-neutral-900 text-neutral-400 border border-dashed border-neutral-600",
} as const;

/** Same tones for plain text (no pill). */
export const TONE_TEXT = {
  success: "text-emerald-300",
  danger: "text-rose-300",
  neutral: "text-neutral-300",
  muted: "text-neutral-400",
} as const;

/** Notice boxes: a soft panel with a thin border. */
export const NOTICE = {
  success: "border border-emerald-500/30 bg-emerald-500/10",
  danger: "border border-rose-500/30 bg-rose-500/10",
  neutral: "border border-neutral-700 bg-neutral-800/50",
} as const;
