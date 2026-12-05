"use server";
// Staf & Undangan and Pengguna & Akses actions (UX-3, PR-91). Each runs in the request's
// active context; the database functions decide what the acting role may do.
import type pg from "pg";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ROLES, type Role } from "../../../auth/policy";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError, type Json, runCommand } from "../../../lib/command";
import { known, nAfter } from "../../../app/(app)/kasir/retry";
import { endMembership, removeRole, revokeSession, setBranch, setDuty } from "../access/access";
import { STALE_CONTEXT, staleContext } from "../context/context";
import { appPool, requestContext } from "../context/store";
import { assignRole, decideRoleRequest } from "../roles/roles";
import { cancelInvite, invite, listStaff } from "./staff";

export type ActionState = { error?: string; ok?: string; link?: string; n?: number };

const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak punya akses untuk tindakan ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang lalu coba lagi.",
  ERR_IDEMPOTENCY_CONFLICT: "Undangan untuk email ini masih menunggu.",
};

async function inContext<T>(f: FormData, fn: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<T>): Promise<T | ActionState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: MESSAGES.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    return await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    if (e instanceof CommandError) return { error: MESSAGES[e.code] ?? MESSAGES.ERR_FORBIDDEN };
    throw e;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string) : "");

export async function inviteAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const email = str(f, "email").trim().toLowerCase();
  const name = str(f, "name").trim();
  const roles = f.getAll("roles").filter((r): r is Role => typeof r === "string" && (ROLES as readonly string[]).includes(r));
  const branchIds = f.getAll("branches").filter((b): b is string => typeof b === "string" && UUID.test(b));
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) || name.length < 2 || roles.length === 0) {
    return { error: "Isi email, nama dan minimal satu peran." };
  }
  const r = await inContext(f, (db) => invite(db, { email, name, roles, branchIds }));
  if ("error" in r) return r as ActionState;
  revalidatePath("/staf");
  const origin = process.env.APP_URL ?? "";
  return { ok: `Undangan untuk ${name} dibuat. Kirim tautan ini ke ${email}; tautan hanya tampil sekali.`, link: `${origin}/undangan#${(r as { token: string }).token}` };
}

// Keyed session commands (HYG-AUDIT-49 m3, AGENTS.md "idempotency key on every … session command"): Batalkan undangan, Cabut Sesi /
// Cabut Semua Sesi and Tugaskan / Akhiri tugas carry the form's per-mount key through runCommand (no SQL change: the definers take no key).
// A retry with the same key replays the stored answer instead of running again. n follows the kasir rule (retry.ts): it moves after every
// known answer (success, refusal: the remounted form gets a fresh key) and stays after an unknown outcome or ERR_IDEMPOTENCY_CONFLICT.
const KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const KEYED_MESSAGES: Record<string, string> = { ...MESSAGES, ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman." };
async function keyed(p: ActionState, f: FormData, command: string, body: Json, work: (db: pg.ClientBase) => Promise<unknown>): Promise<ActionState | null> {
  const next = (s: ActionState): ActionState => ({ ...s, n: (p.n ?? 0) + 1 });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return next({ error: MESSAGES.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return next({ error: STALE_CONTEXT });
  const key = str(f, "key");
  if (!KEY.test(key)) return next({ error: "Formulir kedaluwarsa. Muat ulang halaman." });
  try {
    const out = await withTenantContext(await appPool(), rc.active.context, (db) =>
      runCommand(db, { command, key, body }, async (c) => { await work(c); return null; }));
    if (!out.ok) throw out.error;
    return null;
  } catch (e) {
    if (known(e)) return next({ error: KEYED_MESSAGES[(e as CommandError).code] ?? MESSAGES.ERR_FORBIDDEN });
    if (!(e instanceof CommandError)) console.error("staf: keyed action failed", { command, error: e instanceof Error ? e.name : "unknown" });
    return { error: e instanceof CommandError ? KEYED_MESSAGES[e.code] : "Perubahan belum pasti tersimpan. Coba lagi, atau muat ulang untuk melihat keadaannya.", n: nAfter(p, e) };
  }
}

export async function cancelInviteAction(p: ActionState, f: FormData): Promise<ActionState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  const r = await keyed(p, f, "staff_invite_cancel", { invitation: id }, (db) => cancelInvite(db, id));
  if (r) return r;
  revalidatePath("/staf");
  return { ok: "Undangan dibatalkan.", n: (p.n ?? 0) + 1 };
}

export async function revokeSessionAction(p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  const session = str(f, "session");
  if (!UUID.test(staffId) || (session && !UUID.test(session))) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  const r = await keyed(p, f, "staff_session_revoke", { staff: staffId, session: session || null }, (db) => revokeSession(db, staffId, session || null));
  if (r) return r;
  revalidatePath("/pengguna-akses");
  revalidatePath(`/staf/${staffId}`); // the detail lists the session as "dicabut"
  return { ok: session ? "Sesi dicabut. Perangkat itu keluar pada permintaan berikutnya." : "Semua sesi dicabut.", n: (p.n ?? 0) + 1 };
}

export async function endMembershipAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  if (!UUID.test(staffId)) return { error: MESSAGES.ERR_NOT_FOUND };
  const r = await inContext(f, (db) => endMembership(db, staffId));
  if (r && typeof r === "object" && "error" in r) return r;
  revalidatePath("/staf");
  return { ok: "Keanggotaan diakhiri. Semua sesinya dicabut." };
}

export async function removeRoleAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  const role = str(f, "role");
  if (!UUID.test(staffId) || !(ROLES as readonly string[]).includes(role)) return { error: MESSAGES.ERR_NOT_FOUND };
  const r = await inContext(f, (db) => removeRole(db, staffId, role as Role));
  if (r && typeof r === "object" && "error" in r) return r;
  revalidatePath(`/staf/${staffId}`);
  return { ok: "Peran dicabut." };
}

export async function dutyAction(p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  const duty = str(f, "duty");
  const assign = str(f, "assign") === "1";
  if (!UUID.test(staffId) || (duty !== "data_protection" && duty !== "it_admin")) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  const r = await keyed(p, f, "staff_duty_set", { staff: staffId, duty, assign }, (db) => setDuty(db, staffId, duty, assign));
  if (r) return r;
  revalidatePath("/pengguna-akses");
  return { ok: assign ? "Tugas diberikan." : "Tugas diakhiri.", n: (p.n ?? 0) + 1 };
}

// The roles a branch is assigned to (staff_branch_set accepts only these).
const BRANCH_ROLES: readonly string[] = ["manager", "facility_head", "records_officer", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"];
// role_assign / role_request_decide raise plain SQLSTATEs (not ERR_ codes); their copy.
const ROLE_SQLSTATE: Record<string, string> = {
  "42501": MESSAGES.ERR_FORBIDDEN,
  P0002: "Staf atau permintaan tidak ditemukan, atau keanggotaannya sudah berakhir.",
  "23505": "Peran ini sudah dimiliki atau sudah menunggu persetujuan.",
  "55000": "Permintaan ini sudah diputuskan atau keanggotaan staf sudah berakhir.",
};
async function roleCall<T>(fn: () => Promise<T>): Promise<T | ActionState> {
  try {
    return await fn();
  } catch (e) {
    const msg = ROLE_SQLSTATE[(e as { code?: string }).code ?? ""];
    if (msg) return { error: msg };
    throw e;
  }
}

// role_assign's Level 3 list (0048): Admin Pusat assigns these directly; any other role is a request for the Owner.
const ADMIN_PUSAT_DIRECT = ["manager", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"];
// Ubah Peran on /staf/[id] (audit E2-02, IAM-11, SET-34): add a role, or add branches to a branch role already held.
// role_assign decides who may (Owner any role; Admin Pusat Level 3 directly, any other role as a request to the Owner)
// and refuses the actor's own role set; the action refuses it first too. A new branch role needs at least one branch,
// assigned in the same transaction (DEC-024: branch roles act only at assigned branches).
export async function assignRoleAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  const role = str(f, "role");
  const branchIds = [...new Set(f.getAll("branches").filter((b): b is string => typeof b === "string" && UUID.test(b)))];
  if (!UUID.test(staffId) || !(ROLES as readonly string[]).includes(role)) return { error: "Pilih peran." };
  const branchRole = BRANCH_ROLES.includes(role);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: MESSAGES.ERR_FORBIDDEN };
  // HYG-AUDIT-22: Admin Pusat asking a role outside role_assign's Level 3 list makes a request; branches are added after
  // the Owner approves, so none is needed now.
  const request = rc.active.context.actingRole === "admin_pusat" && !ADMIN_PUSAT_DIRECT.includes(role);
  if (branchRole && !request && branchIds.length === 0) return { error: "Pilih minimal satu cabang untuk peran ini." };
  if (rc.active.context.staffId === staffId) return { error: "Anda tidak dapat mengubah peran Anda sendiri." };
  // roleCall outside inContext: a raw refusal aborts and rolls back the transaction before its copy is chosen.
  const r = await roleCall(() =>
    inContext(f, async (db) => {
      const held = (await listStaff(db)).find((s) => s.staffId === staffId)?.roles.find((x) => x.role === role);
      if (held) {
        // Already held: only the missing branches are added (a Level 2 role has none to add).
        const add = branchRole ? branchIds.filter((b) => !held.branchIds.includes(b)) : [];
        if (add.length === 0) return { error: ROLE_SQLSTATE["23505"] } as ActionState;
        for (const b of add) await setBranch(db, staffId, role as Role, b, true);
        return { ok: "Cabang ditambahkan." } as ActionState;
      }
      const a = await assignRole(db, staffId, role as Role);
      if (a.state === "pending") return { ok: "Menunggu persetujuan Owner. Cabang ditetapkan Owner setelah disetujui." } as ActionState;
      if (a.state === "awaiting_confirmation") return { ok: "Menunggu konfirmasi staf." } as ActionState;
      if (branchRole) for (const b of branchIds) await setBranch(db, staffId, role as Role, b, true);
      return { ok: "Peran ditambahkan." } as ActionState;
    }),
  );
  if ("error" in r && r.error) return r;
  revalidatePath(`/staf/${staffId}`);
  revalidatePath("/staf");
  return r as ActionState;
}

// Permintaan Peran on /staf (owner): approve or reject an Admin Pusat request. role_request_decide refuses a
// non-owner, the requester and the subject.
export async function decideRoleRequestAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const id = str(f, "id");
  const answer = str(f, "answer");
  if (!UUID.test(id) || (answer !== "setujui" && answer !== "tolak")) return { error: MESSAGES.ERR_NOT_FOUND };
  const r = await roleCall(() =>
    inContext(f, async (db) => {
      // Review m9: an approved branch role holds no branch yet; say where to add one.
      const role = (await db.query<{ role: string }>(`select role from role_requests where id = $1`, [id])).rows[0]?.role ?? "";
      return { state: await decideRoleRequest(db, id, answer === "setujui"), branchRole: BRANCH_ROLES.includes(role) };
    }),
  );
  if ("error" in r) return r as ActionState;
  const { state, branchRole } = r as { state: string; branchRole: boolean };
  revalidatePath("/staf");
  const tail = branchRole ? " Tambahkan cabangnya lewat Ubah Peran di halaman staf." : "";
  return { ok: state === "rejected" ? "Permintaan ditolak." : state === "awaiting_confirmation" ? `Disetujui; menunggu konfirmasi staf.${tail}` : `Peran disetujui dan aktif.${tail}` };
}
