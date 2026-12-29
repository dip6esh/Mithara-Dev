/**
 * Calls a "create" database function so that a retry cannot create the same thing twice.
 * The same details sent again reuse the same request ID, and the database returns the first result.
 * Needs database update 041; without it the old function is used (no protection).
 */
import { supabase } from "./supabase";

const KEEP_MS = 30 * 60_000; // after this, identical details count as a new order

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}-${(h >>> 0).toString(36)}`;
}

const memory = new Map<string, { print: string; id: string; at: number }>();

export async function rpcOnce(fn: "place_order" | "create_staff_order" | "create_return_case", params: Record<string, unknown>) {
  const slot = `mithara-request:${fn}`;
  const print = hash(JSON.stringify(params)); // only a fingerprint is saved, never names or addresses
  let saved = memory.get(slot);
  try {
    saved ??= JSON.parse(window.localStorage.getItem(slot) ?? "null") ?? undefined;
  } catch {
    /* storage unavailable: memory only */
  }
  if (!saved || saved.print !== print || Date.now() - saved.at > KEEP_MS) {
    saved = { print, id: crypto.randomUUID(), at: Date.now() };
  }
  // Saved BEFORE sending, so it survives a lost connection or a page reload.
  memory.set(slot, saved);
  try {
    window.localStorage.setItem(slot, JSON.stringify(saved));
  } catch {
    /* memory only */
  }

  let result = await supabase.rpc(`${fn}_once`, { ...params, p_request_id: saved.id });
  if (result.error?.code === "PGRST202") result = await supabase.rpc(fn, params);

  if (!result.error) {
    memory.delete(slot);
    try {
      window.localStorage.removeItem(slot);
    } catch {
      /* nothing to clear */
    }
  }
  return result;
}
