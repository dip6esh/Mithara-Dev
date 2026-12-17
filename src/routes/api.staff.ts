import { createFileRoute } from "@tanstack/react-router";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { STAFF_ROLES, emailToLoginName, isValidEmail, isValidUsername, loginNameToEmail, type StaffRole } from "../lib/roles";

/**
 * Staff account management for the Owner (Admin → Staff page). Runs on the SERVER only.
 *
 * Creating a login needs Supabase's powerful "service role" key. That key lives only in the server's
 * environment (SUPABASE_SERVICE_ROLE_KEY on Vercel) and is never sent to a browser. Every request must
 * carry the caller's own sign-in token, and is refused unless that caller is the Owner. Even then it can
 * only touch accounts that already appear in the staff list, never the Owner or a customer.
 *
 * The one exception is the Owner list (list_owners / add_owner / remove_owner), which lets an Owner
 * give or take away Owner access. Safeguards: only an existing Owner can call it; an existing account can only
 * be promoted if its email is CONFIRMED (so nobody is promoted through an address they don't control); new
 * accounts are created pre-confirmed by the Owner, so nobody else can register that address first; staff
 * accounts can't be promoted; and an Owner can never remove their own access, so the shop can't be left
 * without an Owner.
 */

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const env = (...names: string[]) => {
  for (const n of names) {
    const v = process.env[n];
    if (v) return v;
  }
  return undefined;
};

const OWNER_PAGE = 1000;
/** Every account (Supabase has no "find by email" call). Fine for a shop; only runs on Owner actions. */
async function allUsers(admin: SupabaseClient): Promise<User[]> {
  const users: User[] = [];
  for (let page = 1; page <= 25; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: OWNER_PAGE });
    if (error) throw new HttpError(500, "Could not look up accounts.");
    users.push(...data.users);
    if (data.users.length < OWNER_PAGE) break;
  }
  return users;
}

/** A long random password nobody ever sees: used for Owners who will sign in with Google only. */
const randomPassword = () => {
  const bytes = new Uint8Array(30);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

const toOwner = (u: User, callerId: string) => {
  const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
  const name = [meta.full_name, meta.name, meta.display_name].find((v) => typeof v === "string" && v.trim()) as string | undefined;
  return {
    id: u.id,
    email: emailToLoginName(u.email ?? ""),
    name: name ?? null,
    lastSignIn: u.last_sign_in_at ?? null,
    isMe: u.id === callerId,
  };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function configured() {
  const url = env("SUPABASE_URL", "VITE_SUPABASE_URL");
  const anon = env("SUPABASE_ANON_KEY", "VITE_SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_PUBLISHABLE_KEY");
  const service = env("SUPABASE_SERVICE_ROLE_KEY");
  return { url, anon, service };
}

/** Who is calling? Must be signed in as the Owner. */
async function requireOwner(request: Request, url: string, anon: string) {
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) throw new HttpError(401, "Please sign in again.");
  const { data, error } = await createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } }).auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Your session has expired. Please sign in again.");
  if (data.user.app_metadata?.role !== "admin") throw new HttpError(403, "Only the owner can manage staff.");
  return data.user;
}

const cleanRoles = (v: unknown): StaffRole[] => {
  if (!Array.isArray(v)) throw new HttpError(400, "Choose at least one role.");
  const roles = [...new Set(v.map(String))].filter((r): r is StaffRole => STAFF_ROLES.includes(r as StaffRole));
  if (roles.length === 0) throw new HttpError(400, "Choose at least one role.");
  return roles;
};

const cleanName = (v: unknown) => {
  const s = String(v ?? "").trim();
  if (s.length < 1 || s.length > 60) throw new HttpError(400, "Please enter the person's name (up to 60 characters).");
  return s;
};

const cleanPassword = (v: unknown) => {
  const s = String(v ?? "");
  if (s.length < 8) throw new HttpError(400, "The password must be at least 8 characters.");
  if (s.length > 72) throw new HttpError(400, "The password is too long (72 characters at most).");
  return s;
};

/** The target must already be in the staff list: this endpoint never touches the Owner or customers. */
async function requireStaffTarget(admin: SupabaseClient, userId: unknown) {
  const id = String(userId ?? "");
  if (!UUID.test(id)) throw new HttpError(400, "Unknown staff member.");
  const { data, error } = await admin.from("staff_members").select("user_id, login_name").eq("user_id", id).maybeSingle();
  if (error) throw new HttpError(500, "Could not look up that staff member.");
  if (!data) throw new HttpError(404, "That staff member was not found.");
  return data as { user_id: string; login_name: string };
}

async function handle(request: Request): Promise<Response> {
  const { url, anon, service } = configured();
  if (!url || !anon) throw new HttpError(503, "The server is missing its Supabase address.", "not_configured");

  const caller = await requireOwner(request, url, anon);

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Bad request.");
  }
  const action = String(body.action ?? "");

  // Lets the Staff page show a friendly "one-time setup needed" message instead of a failed button.
  if (action === "status") return json({ ok: true, configured: !!service });

  if (!service) {
    throw new HttpError(
      503,
      "Staff accounts are not switched on yet. The server needs the SUPABASE_SERVICE_ROLE_KEY setting.",
      "not_configured",
    );
  }
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

  switch (action) {
    case "list_owners": {
      const owners = (await allUsers(admin))
        .filter((u) => u.app_metadata?.role === "admin")
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((u) => toOwner(u, caller.id));
      return json({ ok: true, owners });
    }

    case "add_owner": {
      // The Owner types who to add; that person is then let in as an Owner the moment they sign in.
      //  - Already has an account (e.g. a customer): they are simply promoted; they sign in the way they always do.
      //  - No account yet: one is made now. "google": they sign in with Google using that email (Supabase matches
      //    it to this account), so no password exists. "password": a starting password is set (an email or a
      //    username), and they are offered the chance to choose their own at first sign-in.
      const login = String(body.login ?? body.email ?? "").trim().toLowerCase();
      const mode = body.mode === "password" ? "password" : "google";
      const isEmail = login.includes("@");
      if (isEmail ? !isValidEmail(login) : !isValidUsername(login)) {
        throw new HttpError(
          400,
          isEmail
            ? "That email address does not look right."
            : "A username can use letters, numbers, dots, dashes and underscores (2 to 30 characters), for example ravi.k",
        );
      }
      if (isEmail && /@example\.com$/.test(login)) throw new HttpError(400, "Please use the person's real email address.");
      if (!isEmail && mode === "google") throw new HttpError(400, "Google sign-in needs an email address. For a username, choose the password option.");
      const displayName = String(body.displayName ?? "").trim().slice(0, 60);
      const email = loginNameToEmail(login);

      const target = (await allUsers(admin)).find((u) => u.email?.toLowerCase() === email);
      if (target) {
        if (target.app_metadata?.role === "admin") throw new HttpError(409, "That person is already an Owner.");
        if (!target.email_confirmed_at) {
          throw new HttpError(400, "That account's email has not been confirmed yet. Ask them to confirm it (or sign in with Google), then try again.");
        }
        const { data: staffRow, error: staffErr } = await admin.from("staff_members").select("user_id").eq("user_id", target.id).maybeSingle();
        const staffTableMissing = staffErr?.code === "42P01" || staffErr?.code === "PGRST205";
        if (staffErr && !staffTableMissing) throw new HttpError(500, "Could not check the staff list.");
        if (staffRow || target.app_metadata?.role === "staff") {
          throw new HttpError(409, "This person is on your staff list. Remove them from staff first, then add them as an Owner.");
        }
        const { error: upErr } = await admin.auth.admin.updateUserById(target.id, {
          app_metadata: { ...(target.app_metadata ?? {}), role: "admin" },
        });
        if (upErr) throw new HttpError(500, "Could not make that person an Owner.");
        console.info(`owner promoted: ${target.id} by ${caller.id}`);
        return json({ ok: true, created: false, loginName: login });
      }

      const password = mode === "password" ? cleanPassword(body.password) : randomPassword();
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          ...(displayName ? { display_name: displayName } : {}),
          ...(isEmail ? {} : { login_name: login }),
          must_change_password: mode === "password",
        },
        app_metadata: { role: "admin" },
      });
      if (createErr || !created.user) {
        const msg = createErr?.message ?? "";
        if (/already|registered|exists/i.test(msg)) throw new HttpError(409, "That sign-in name is already in use.");
        throw new HttpError(400, msg || "Could not create the account.");
      }
      console.info(`owner created: ${created.user.id} (${mode}) by ${caller.id}`);
      return json({ ok: true, created: true, loginName: login });
    }

    case "remove_owner": {
      const id = String(body.userId ?? "");
      if (!UUID.test(id)) throw new HttpError(400, "Unknown Owner.");
      if (id === caller.id) throw new HttpError(400, "You can't remove your own Owner access. Ask another Owner to do it.");
      const { data: found, error: getErr } = await admin.auth.admin.getUserById(id);
      if (getErr || !found.user) throw new HttpError(404, "That person was not found.");
      if (found.user.app_metadata?.role !== "admin") throw new HttpError(404, "That person is not an Owner.");

      const rest = { ...(found.user.app_metadata ?? {}) } as Record<string, unknown>;
      delete rest.role;
      const { error: upErr } = await admin.auth.admin.updateUserById(id, { app_metadata: { ...rest, role: null } });
      if (upErr) throw new HttpError(500, "Could not remove Owner access.");
      const { data: after } = await admin.auth.admin.getUserById(id);
      if (after?.user?.app_metadata?.role === "admin") throw new HttpError(500, "Owner access could not be removed. Nothing was changed.");
      console.info(`owner removed: ${id} by ${caller.id}`);
      return json({ ok: true });
    }

    case "create": {
      const displayName = cleanName(body.displayName);
      const roles = cleanRoles(body.roles);
      const password = cleanPassword(body.password);
      const loginName = String(body.loginName ?? "").trim();
      const isEmail = loginName.includes("@");
      if (isEmail ? !isValidEmail(loginName) : !isValidUsername(loginName)) {
        throw new HttpError(
          400,
          isEmail
            ? "That email address does not look right."
            : "A username can use letters, numbers, dots, dashes and underscores (2 to 30 characters), for example ravi or ravi.k",
        );
      }
      const shownLogin = loginName.toLowerCase();

      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email: loginNameToEmail(shownLogin),
        password,
        email_confirm: true,
        user_metadata: { display_name: displayName, login_name: shownLogin, must_change_password: true },
        // Never 'admin': that is the Owner. Staff permissions come from the staff list, not from here.
        app_metadata: { role: "staff" },
      });
      if (createErr || !created.user) {
        const msg = createErr?.message ?? "";
        if (/already|registered|exists/i.test(msg)) throw new HttpError(409, "That sign-in name is already in use.");
        throw new HttpError(400, msg || "Could not create the account.");
      }

      const { error: rowErr } = await admin.from("staff_members").insert({
        user_id: created.user.id,
        display_name: displayName,
        login_name: shownLogin,
        roles,
        active: true,
      });
      if (rowErr) {
        await admin.auth.admin.deleteUser(created.user.id); // leave nothing half-made
        if (rowErr.code === "42P01" || rowErr.code === "PGRST205") {
          throw new HttpError(503, "The staff database update (migration 014) has not been run yet.", "not_migrated");
        }
        throw new HttpError(500, "Could not save the staff member. Nothing was created.");
      }
      return json({ ok: true, userId: created.user.id, loginName: shownLogin });
    }

    case "update": {
      const target = await requireStaffTarget(admin, body.userId);
      const patch: Record<string, unknown> = {};
      if (body.displayName !== undefined) patch.display_name = cleanName(body.displayName);
      if (body.roles !== undefined) patch.roles = cleanRoles(body.roles);
      if (Object.keys(patch).length === 0) throw new HttpError(400, "Nothing to change.");
      const { error } = await admin.from("staff_members").update(patch).eq("user_id", target.user_id);
      if (error) throw new HttpError(500, "Could not save the changes.");
      if (patch.display_name) {
        const { data: u } = await admin.auth.admin.getUserById(target.user_id);
        await admin.auth.admin.updateUserById(target.user_id, {
          user_metadata: { ...(u?.user?.user_metadata ?? {}), display_name: patch.display_name },
        });
      }
      return json({ ok: true });
    }

    case "reset_password": {
      const target = await requireStaffTarget(admin, body.userId);
      const password = cleanPassword(body.password);
      const { data: u } = await admin.auth.admin.getUserById(target.user_id);
      const { error } = await admin.auth.admin.updateUserById(target.user_id, {
        password,
        user_metadata: { ...(u?.user?.user_metadata ?? {}), must_change_password: true },
      });
      if (error) throw new HttpError(400, error.message || "Could not reset the password.");
      return json({ ok: true });
    }

    case "set_active": {
      const target = await requireStaffTarget(admin, body.userId);
      const active = body.active === true;
      // Staff list first: that switches their access off in the database straight away.
      const { error } = await admin.from("staff_members").update({ active }).eq("user_id", target.user_id);
      if (error) throw new HttpError(500, "Could not change their status.");
      // Then block / allow new sign-ins.
      const { error: banErr } = await admin.auth.admin.updateUserById(target.user_id, {
        ban_duration: active ? "none" : "876000h",
      });
      if (banErr) throw new HttpError(500, "Their access was changed, but sign-in could not be updated.");
      return json({ ok: true });
    }

    case "remove": {
      const target = await requireStaffTarget(admin, body.userId);
      const { error } = await admin.auth.admin.deleteUser(target.user_id);
      if (error) throw new HttpError(500, "Could not remove that account.");
      return json({ ok: true });
    }

    default:
      throw new HttpError(400, "Unknown action.");
  }
}

export const Route = createFileRoute("/api/staff")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        try {
          return await handle(request);
        } catch (e) {
          if (e instanceof HttpError) return json({ ok: false, error: e.message, code: e.code }, e.status);
          console.error("staff api error:", e);
          return json({ ok: false, error: "Something went wrong on the server." }, 500);
        }
      },
    },
  },
});
