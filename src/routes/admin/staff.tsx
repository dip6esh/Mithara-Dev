import { SetupNote } from "../../components/admin/SetupNote";
import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Check, Copy, Crown, Eye, EyeOff, KeyRound, Loader2, Pencil, Plus, ShieldCheck, Trash2, UserX, UserCheck, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { OWNERS_LIST_CACHE_KEY, STAFF_LIST_CACHE_KEY, STAFF_SETUP_CACHE_KEY, hasCache, useCachedState } from "../../lib/adminCache";
import { ROLE_INFO, STAFF_ROLES, isValidEmail, isValidUsername, type StaffRole } from "../../lib/roles";
import { StaffApiError, generatePassword, staffApi, type OwnerRow, type StaffMember } from "../../lib/staffApi";
import { ModalBackdrop } from "../../components/ModalBackdrop";
import { ConfirmDialog } from "../../components/admin/ConfirmDialog";

export const Route = createFileRoute("/admin/staff")({
  head: () => ({ meta: [{ title: "Staff — Mithara Admin" }] }),
  component: StaffPage,
});

const inputCls =
  "h-11 w-full rounded-xl border border-border bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-[#d39c54] focus:outline-none focus:ring-4 focus:ring-[#d39c54]/20";

function StaffPage() {
  // Shown instantly from the last visit (or the sign-in warm-up) while a quiet refresh brings it up to date.
  const [staff, setStaff] = useCachedState<StaffMember[]>(STAFF_LIST_CACHE_KEY, []);
  const [loading, setLoading] = useState(() => !hasCache(STAFF_LIST_CACHE_KEY));
  const [notMigrated, setNotMigrated] = useState(false);
  const [needsKey, setNeedsKey] = useCachedState<boolean>(STAFF_SETUP_CACHE_KEY, false);

  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [resetting, setResetting] = useState<StaffMember | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "disable" | "enable" | "remove"; person: StaffMember } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("staff_members").select("*").order("created_at", { ascending: true });
    if (error) {
      if (error.code === "42P01" || error.code === "PGRST205") setNotMigrated(true);
      else toast.error("Could not load staff");
    } else {
      setNotMigrated(false);
      setStaff((data as StaffMember[]) ?? []);
    }
    setLoading(false);
  }, [setStaff]);

  useEffect(() => {
    void load();
    // Is the secret key set up on the server? (decides whether to show the one-time setup notice)
    staffApi<{ configured: boolean }>("status")
      .then((r) => setNeedsKey(!r.configured))
      .catch(() => undefined);
  }, [load, setNeedsKey]);

  const runConfirm = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      const { kind, person } = confirm;
      if (kind === "remove") await staffApi("remove", { userId: person.user_id });
      else await staffApi("set_active", { userId: person.user_id, active: kind === "enable" });
      toast.success(kind === "remove" ? "Staff member removed" : kind === "enable" ? "Access switched on" : "Access switched off");
      setConfirm(null);
      await load();
    } catch (e) {
      toast.error(e instanceof StaffApiError ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl font-semibold text-foreground">Staff &amp; access</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Give each person a sign-in and choose what they can do. A person can have more than one role.
          </p>
        </div>
        <button
          onClick={() => setShowAdd(true)}
          disabled={notMigrated}
          className="inline-flex items-center gap-2 rounded-full bg-[#d39c54] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#c08a42] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          Add staff
        </button>
      </div>

      {notMigrated && (
        <SetupNote title="Staff needs a database update">
          Ask your developer to run update 014, then refresh this page.
        </SetupNote>
      )}
      {needsKey && !notMigrated && (
        <SetupNote title="Adding staff needs a one-time server setting">
          Ask your developer to add the <code>SUPABASE_SERVICE_ROLE_KEY</code> setting on the server and redeploy. New staff logins cannot be created until then.
        </SetupNote>
      )}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {STAFF_ROLES.map((r) => (
          <div key={r} className="rounded-2xl border border-border bg-card p-4">
            <p className="text-sm font-semibold text-foreground">{ROLE_INFO[r].label}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{ROLE_INFO[r].description}</p>
          </div>
        ))}
      </section>

      <section className="overflow-hidden rounded-3xl border border-border bg-card">
        {loading ? (
          <p className="p-6 text-sm text-muted-foreground">Loading…</p>
        ) : staff.length === 0 ? (
          <div className="p-10 text-center">
            <ShieldCheck className="mx-auto h-8 w-8 text-muted-foreground/60" />
            <p className="mt-3 text-sm font-medium text-foreground">No staff yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Add your kitchen, counter and delivery team so each person sees only what they need.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {staff.map((p) => (
              <li key={p.user_id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#282345] text-sm font-semibold text-[#ebb976]">
                  {(p.display_name[0] ?? "?").toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                    {p.display_name}
                    {!p.active && (
                      <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-600">
                        Access off
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">Signs in as {p.login_name}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {p.roles.map((r) => (
                      <span key={r} className="rounded-full bg-[#d39c54]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#9a6420]">
                        {ROLE_INFO[r].label}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <IconBtn label="Edit roles" onClick={() => setEditing(p)}>
                    <Pencil className="h-4 w-4" />
                  </IconBtn>
                  <IconBtn label="Reset password" onClick={() => setResetting(p)}>
                    <KeyRound className="h-4 w-4" />
                  </IconBtn>
                  <IconBtn
                    label={p.active ? "Switch access off" : "Switch access on"}
                    onClick={() => setConfirm({ kind: p.active ? "disable" : "enable", person: p })}
                  >
                    {p.active ? <UserX className="h-4 w-4" /> : <UserCheck className="h-4 w-4" />}
                  </IconBtn>
                  <IconBtn label="Remove" danger onClick={() => setConfirm({ kind: "remove", person: p })}>
                    <Trash2 className="h-4 w-4" />
                  </IconBtn>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <OwnersSection />

      {showAdd && (
        <AddStaffModal
          onClose={() => setShowAdd(false)}
          onNeedsKey={() => setNeedsKey(true)}
          onDone={() => {
            void load();
          }}
        />
      )}
      {editing && (
        <EditStaffModal
          person={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
      {resetting && <ResetPasswordModal person={resetting} onClose={() => setResetting(null)} />}

      {confirm && (
        <ConfirmDialog
          title={
            confirm.kind === "remove"
              ? `Remove ${confirm.person.display_name}?`
              : confirm.kind === "disable"
                ? `Switch off ${confirm.person.display_name}'s access?`
                : `Switch on ${confirm.person.display_name}'s access?`
          }
          intro={
            confirm.kind === "remove"
              ? "Their login is deleted for good."
              : confirm.kind === "disable"
                ? "They are signed out of the system and cannot sign in until you switch it back on."
                : "They can sign in again with their existing password."
          }
          effects={
            confirm.kind === "remove"
              ? ["Orders and invoices they handled stay exactly as they are.", "This cannot be undone. To give access again, add them as new staff."]
              : []
          }
          confirmLabel={confirm.kind === "remove" ? "Remove" : confirm.kind === "disable" ? "Switch off" : "Switch on"}
          tone={confirm.kind === "enable" ? "default" : "danger"}
          busy={busy}
          onConfirm={() => void runConfirm()}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

/* ----------------------------- small pieces ----------------------------- */

function Notice({ tone, title, children }: { tone: "warn"; title: string; children: React.ReactNode }) {
  void tone;
  return (
    <div className="rounded-2xl border border-border bg-muted/50 p-4 text-sm text-foreground">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 leading-relaxed text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-xs">
        {children}
      </p>
    </div>
  );
}

function IconBtn({
  label,
  onClick,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={`flex h-9 w-9 items-center justify-center rounded-full border border-border bg-background transition ${
        danger ? "text-rose-600 hover:border-rose-400 hover:bg-rose-500/10" : "text-foreground hover:border-[#d39c54] hover:bg-[#d39c54]/10"
      }`}
    >
      {children}
    </button>
  );
}

function ModalCard({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <ModalBackdrop onClose={onClose}>
      <div className="admin-theme relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-2xl">
        <button
          onClick={onClose}
          aria-label="Close"
          className="absolute top-4 right-4 flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
        >
          <X className="h-4 w-4" />
        </button>
        <h2 className="pr-8 font-serif text-2xl font-semibold text-foreground">{title}</h2>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        <div className="mt-5">{children}</div>
      </div>
    </ModalBackdrop>
  );
}

function RolePicker({ value, onChange }: { value: StaffRole[]; onChange: (v: StaffRole[]) => void }) {
  const toggle = (r: StaffRole) => onChange(value.includes(r) ? value.filter((x) => x !== r) : [...value, r]);
  return (
    <div className="space-y-2">
      {STAFF_ROLES.map((r) => {
        const on = value.includes(r);
        return (
          <button
            key={r}
            type="button"
            onClick={() => toggle(r)}
            className={`flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition ${
              on ? "border-[#d39c54] bg-[#d39c54]/10" : "border-border bg-background hover:border-[#d39c54]/60"
            }`}
          >
            <span
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                on ? "border-[#d39c54] bg-[#d39c54] text-white" : "border-border bg-card"
              }`}
            >
              {on && <Check className="h-3.5 w-3.5" />}
            </span>
            <span>
              <span className="block text-sm font-semibold text-foreground">{ROLE_INFO[r].label}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{ROLE_INFO[r].description}</span>
            </span>
          </button>
        );
      })}
      {value.includes("manager") && value.length > 1 && (
        <p className="text-xs text-muted-foreground">
          A Manager can already do everything the Counter, Kitchen and Delivery roles can, so the extra roles add nothing for them.
        </p>
      )}
    </div>
  );
}

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(true);
  return (
    <div>
      <div className="relative">
        <input
          type={show ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="new-password"
          className={`${inputCls} pr-11 font-mono`}
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-label={show ? "Hide password" : "Show password"}
          className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground hover:text-foreground"
        >
          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
      <button type="button" onClick={() => onChange(generatePassword())} className="mt-2 text-xs font-semibold text-[#b9772a] hover:underline">
        Generate a password for me
      </button>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-xs font-semibold text-foreground">{children}</label>;
}

function CopyBlock({ lines }: { lines: Array<[string, string]> }) {
  const text = lines.map(([k, v]) => `${k}: ${v}`).join("\n");
  return (
    <div className="rounded-2xl border border-border bg-muted/40 p-4">
      {lines.map(([k, v]) => (
        <p key={k} className="flex justify-between gap-4 py-1 text-sm">
          <span className="text-muted-foreground">{k}</span>
          <span className="font-mono font-semibold text-foreground">{v}</span>
        </p>
      ))}
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(
            () => toast.success("Copied"),
            () => toast.error("Could not copy"),
          );
        }}
        className="mt-3 inline-flex items-center gap-2 rounded-full border border-border bg-background px-3.5 py-1.5 text-xs font-semibold text-foreground hover:border-[#d39c54]"
      >
        <Copy className="h-3.5 w-3.5" />
        Copy details
      </button>
    </div>
  );
}

/* ------------------------------- modals --------------------------------- */

function AddStaffModal({ onClose, onDone, onNeedsKey }: { onClose: () => void; onDone: () => void; onNeedsKey: () => void }) {
  const [name, setName] = useState("");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState(() => generatePassword());
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ login: string; password: string; name: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const l = login.trim();
    if (!name.trim()) return toast.error("Please enter the person's name.");
    if (!l) return toast.error("Please choose a sign-in name.");
    if (l.includes("@") ? !isValidEmail(l) : !isValidUsername(l)) {
      return toast.error(
        l.includes("@") ? "That email address does not look right." : "Use letters and numbers only for the username, for example: ravi",
      );
    }
    if (password.length < 8) return toast.error("The password needs at least 8 characters.");
    if (roles.length === 0) return toast.error("Choose at least one role.");
    setBusy(true);
    try {
      await staffApi("create", { displayName: name.trim(), loginName: l, password, roles });
      setCreated({ login: l.toLowerCase(), password, name: name.trim() });
      onDone();
    } catch (err) {
      if (err instanceof StaffApiError && err.code === "not_configured") onNeedsKey();
      toast.error(err instanceof StaffApiError ? err.message : "Could not create the account");
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    return (
      <ModalCard title={`${created.name} is ready`} subtitle="Share these details with them. When they first sign in they'll be offered the chance to choose their own password (they can skip it)." onClose={onClose}>
        <CopyBlock lines={[["Sign in as", created.login], ["Starting password", created.password]]} />
        <p className="mt-3 text-xs text-muted-foreground">
          This password is shown only now. If it gets lost, use “Reset password” on their row.
        </p>
        <button onClick={onClose} className="mt-5 h-11 w-full rounded-xl bg-[#282345] text-sm font-semibold text-white hover:bg-[#1c1733]">
          Done
        </button>
      </ModalCard>
    );
  }

  return (
    <ModalCard title="Add staff" subtitle="They'll see only the pages their roles allow." onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <Label>Name</Label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ravi Kumar" maxLength={60} className={inputCls} />
        </div>
        <div>
          <Label>Sign-in name</Label>
          <input
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            placeholder="a username like ravi, or an email address"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={inputCls}
          />
          <p className="mt-1.5 text-xs text-muted-foreground">No email? Just pick a short username. They type this on the sign-in screen.</p>
        </div>
        <div>
          <Label>Starting password</Label>
          <PasswordField value={password} onChange={setPassword} />
        </div>
        <div>
          <Label>Roles (choose one or more)</Label>
          <RolePicker value={roles} onChange={setRoles} />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#282345] text-sm font-semibold text-white transition hover:bg-[#1c1733] disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create account"}
        </button>
      </form>
    </ModalCard>
  );
}

function EditStaffModal({ person, onClose, onSaved }: { person: StaffMember; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(person.display_name);
  const [roles, setRoles] = useState<StaffRole[]>(person.roles);
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return toast.error("Please enter a name.");
    if (roles.length === 0) return toast.error("Choose at least one role.");
    setBusy(true);
    try {
      await staffApi("update", { userId: person.user_id, displayName: name.trim(), roles });
      toast.success("Saved. Changes apply within a couple of minutes.");
      onSaved();
    } catch (err) {
      toast.error(err instanceof StaffApiError ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalCard title={`Edit ${person.display_name}`} subtitle={`Signs in as ${person.login_name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        <div>
          <Label>Name</Label>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={inputCls} />
        </div>
        <div>
          <Label>Roles</Label>
          <RolePicker value={roles} onChange={setRoles} />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#282345] text-sm font-semibold text-white transition hover:bg-[#1c1733] disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save changes"}
        </button>
      </form>
    </ModalCard>
  );
}

function ResetPasswordModal({ person, onClose }: { person: StaffMember; onClose: () => void }) {
  const [password, setPassword] = useState(() => generatePassword());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return toast.error("The password needs at least 8 characters.");
    setBusy(true);
    try {
      await staffApi("reset_password", { userId: person.user_id, password });
      setDone(password);
    } catch (err) {
      toast.error(err instanceof StaffApiError ? err.message : "Could not reset the password");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <ModalCard title="Password reset" subtitle="When they next sign in they'll be offered the chance to choose their own password (they can skip it)." onClose={onClose}>
        <CopyBlock lines={[["Sign in as", person.login_name], ["Starting password", done]]} />
        <button onClick={onClose} className="mt-5 h-11 w-full rounded-xl bg-[#282345] text-sm font-semibold text-white hover:bg-[#1c1733]">
          Done
        </button>
      </ModalCard>
    );
  }

  return (
    <ModalCard title={`Reset password for ${person.display_name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <Label>New starting password</Label>
          <PasswordField value={password} onChange={setPassword} />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#282345] text-sm font-semibold text-white transition hover:bg-[#1c1733] disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Reset password"}
        </button>
      </form>
    </ModalCard>
  );
}

/* ------------------------------- owners --------------------------------- */

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "Not yet";

/**
 * The Owners: people who can do everything, including managing staff. An Owner can add another Owner by
 * email (the person signs in once with Google, or has an account, then is added here) or remove one.
 * To change an Owner's email, add the new one and remove the old one. You can't remove yourself.
 */
function OwnersSection() {
  // Shown instantly from the last visit (or the sign-in warm-up) while a quiet refresh brings it up to date.
  const [owners, setOwners] = useCachedState<OwnerRow[] | null>(OWNERS_LIST_CACHE_KEY, null);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [removing, setRemoving] = useState<OwnerRow | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await staffApi<{ owners: OwnerRow[] }>("list_owners");
      setOwners(r.owners);
      setError(null);
    } catch (e) {
      setError(e instanceof StaffApiError ? e.message : "Could not load the Owners.");
    }
  }, [setOwners]);

  useEffect(() => {
    void load();
  }, [load]);

  const runRemove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await staffApi("remove_owner", { userId: removing.id });
      toast.success("Owner access removed");
      setRemoving(null);
      await load();
    } catch (e) {
      toast.error(e instanceof StaffApiError ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-2xl font-semibold text-foreground">Owners</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Owners can do everything, including managing staff and seeing all orders and customers. Add their email here first; they are let in as an Owner when they sign in. Keep this list short.
          </p>
        </div>
        <button
          onClick={() => setShowAdd(true)}
          className="inline-flex items-center gap-2 rounded-full border border-[#d39c54] bg-[#d39c54]/10 px-5 py-2.5 text-sm font-semibold text-[#9a6420] transition hover:bg-[#d39c54]/20"
        >
          <Plus className="h-4 w-4" />
          Add owner
        </button>
      </div>

      <div className="overflow-hidden rounded-3xl border border-border bg-card">
        {owners === null ? (
          <p className="p-6 text-sm text-muted-foreground">{error ?? "Loading…"}</p>
        ) : (
          <ul className="divide-y divide-border">
            {owners.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#282345] text-[#ebb976]">
                  <Crown className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                    {o.name || o.email}
                    {o.isMe && (
                      <span className="rounded-full bg-[#d39c54]/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#9a6420]">
                        You
                      </span>
                    )}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {o.name ? `${o.email} · ` : ""}
                    {o.lastSignIn ? `Last signed in ${fmtDate(o.lastSignIn)}` : "Hasn't signed in yet"}
                  </p>
                </div>
                {o.isMe ? (
                  <IconBtn label="Change my password" onClick={() => setChangingPassword(true)}>
                    <KeyRound className="h-4 w-4" />
                  </IconBtn>
                ) : (
                  <IconBtn label="Remove Owner access" danger onClick={() => setRemoving(o)}>
                    <Trash2 className="h-4 w-4" />
                  </IconBtn>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {showAdd && (
        <AddOwnerModal
          onClose={() => setShowAdd(false)}
          onDone={() => {
            void load();
          }}
        />
      )}
      {changingPassword && <ChangeMyPasswordModal onClose={() => setChangingPassword(false)} />}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name || removing.email} as Owner?`}
          intro="They will no longer be able to open the management console or manage staff."
          effects={[
            "Their customer account, if they have one, stays as it is.",
            "Screens they already have open can keep working for up to about an hour.",
            "You can add them again at any time.",
          ]}
          confirmLabel="Remove Owner"
          tone="danger"
          busy={busy}
          onConfirm={() => void runRemove()}
          onClose={() => setRemoving(null)}
        />
      )}
    </section>
  );
}

function AddOwnerModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [login, setLogin] = useState("");
  const [withPassword, setWithPassword] = useState(false);
  const [password, setPassword] = useState(() => generatePassword());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ login: string; created: boolean; mode: "google" | "password"; password: string } | null>(null);

  const l = login.trim().toLowerCase();
  const isUsername = l.length > 0 && !l.includes("@");
  // A username has no Google account behind it, so it always needs a password. An email can sign in with
  // Google either way; the password is an optional extra.
  const effectiveMode = isUsername || withPassword ? "password" : "google";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!l) return toast.error("Please enter their email or a username.");
    if (l.includes("@") ? !isValidEmail(l) : !isValidUsername(l)) {
      return toast.error(l.includes("@") ? "That email address does not look right." : "Use letters and numbers only for the username, for example: ravi");
    }
    if (effectiveMode === "password" && password.length < 8) return toast.error("The password needs at least 8 characters.");
    setBusy(true);
    try {
      const r = await staffApi<{ created: boolean; loginName: string }>("add_owner", {
        login: l,
        mode: effectiveMode,
        password: effectiveMode === "password" ? password : undefined,
        displayName: name.trim() || undefined,
      });
      setResult({ login: r.loginName, created: r.created, mode: effectiveMode, password });
      onDone();
    } catch (err) {
      toast.error(err instanceof StaffApiError ? err.message : "Could not add the Owner");
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const signInUrl = `${typeof window !== "undefined" ? window.location.origin : ""}/admin/login`;
    return (
      <ModalCard title="Owner added" subtitle={`${result.login} is now an Owner.`} onClose={onClose}>
        {!result.created ? (
          <p className="text-sm leading-relaxed text-muted-foreground">
            They already had an account, so nothing else is needed. Ask them to sign in to the management console the way they
            usually do (if they are signed in now, they should sign out and in again).
          </p>
        ) : result.mode === "google" ? (
          <p className="text-sm leading-relaxed text-muted-foreground">
            Ask them to open the management console and tap <strong className="text-foreground">Continue with Google</strong>, using
            the Google account for <strong className="text-foreground">{result.login}</strong>. No password is needed.
          </p>
        ) : (
          <>
            <CopyBlock lines={[["Sign in at", signInUrl], ["Sign in as", result.login], ["Starting password", result.password]]} />
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              When they first sign in with the password they'll be offered the chance to choose their own (they can skip it), and they
              can change it any time later. This starting password is shown only now.
              {result.login.includes("@") && " They can also just tap Continue with Google with this email, with no password."}
            </p>
          </>
        )}
        <button onClick={onClose} className="mt-5 h-11 w-full rounded-xl bg-[#282345] text-sm font-semibold text-white hover:bg-[#1c1733]">
          Done
        </button>
      </ModalCard>
    );
  }

  return (
    <ModalCard title="Add owner" subtitle="Add their email first. They're let in as an Owner when they sign in." onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <Label>Name (optional)</Label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Priya Shah" maxLength={60} className={inputCls} />
        </div>
        <div>
          <Label>Their email, or a username</Label>
          <input
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            placeholder="name@gmail.com"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            className={inputCls}
          />
        </div>
        <div className="rounded-2xl border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
          {isUsername ? (
            <>A username has no Google account, so they sign in with a password. Set a starting password below.</>
          ) : (
            <>
              <strong className="text-foreground">Google sign-in is always available.</strong> They tap Continue with Google using
              this email (it must be a Google account, such as Gmail or Google Workspace), with no password.
            </>
          )}
        </div>
        {!isUsername && (
          <button
            type="button"
            onClick={() => setWithPassword((v) => !v)}
            className={`flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition ${
              withPassword ? "border-[#d39c54] bg-[#d39c54]/10" : "border-border bg-background hover:border-[#d39c54]/60"
            }`}
          >
            <span
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                withPassword ? "border-[#d39c54] bg-[#d39c54] text-white" : "border-border bg-card"
              }`}
            >
              {withPassword && <Check className="h-3.5 w-3.5" />}
            </span>
            <span>
              <span className="block text-sm font-semibold text-foreground">Also let them sign in with a password</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                Set a starting password. They choose their own the first time, and can change it any time.
              </span>
            </span>
          </button>
        )}
        {effectiveMode === "password" && (
          <div>
            <Label>Starting password</Label>
            <PasswordField value={password} onChange={setPassword} />
          </div>
        )}
        <p className="rounded-2xl border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
          Owners can see and change everything, including staff, orders and customer details. Only add someone you trust fully. If
          they already have a customer account with this email, they are simply made an Owner.
        </p>
        <button
          type="submit"
          disabled={busy}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#282345] text-sm font-semibold text-white transition hover:bg-[#1c1733] disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Make Owner"}
        </button>
      </form>
    </ModalCard>
  );
}

/** Any Owner can change their own password here at any time (also lets a Google-only Owner add one). */
function ChangeMyPasswordModal({ onClose }: { onClose: () => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 8) return toast.error("Please use at least 8 characters.");
    if (pw !== pw2) return toast.error("The two passwords do not match.");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw, data: { must_change_password: false } });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Your password has been changed.");
    onClose();
  };

  return (
    <ModalCard title="Change my password" subtitle="Use at least 8 characters. You'll use it next time you sign in with your email or username." onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <Label>New password</Label>
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" className={inputCls} />
        </div>
        <div>
          <Label>Type it again</Label>
          <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" className={inputCls} />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#282345] text-sm font-semibold text-white transition hover:bg-[#1c1733] disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save password"}
        </button>
      </form>
    </ModalCard>
  );
}
