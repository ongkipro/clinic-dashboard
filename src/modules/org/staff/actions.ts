"use server";
// Staf & Undangan and Pengguna & Akses actions (UX-3, PR-91). Each runs in the request's
// active context; the database functions decide what the acting role may do.
import type pg from "pg";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requiresTotp, ROLES, type Role } from "../../../auth/policy";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError, type Json, runCommand } from "../../../lib/command";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { known, nAfter } from "../../retry";
import { endMembership, removeRole, revokeSession, setBranch, setDuty } from "../access/access";
import { STALE_CONTEXT, staleContext } from "../context/context";
import { appPool, requestContext } from "../context/store";
import { assignRole, decideRoleRequest } from "../roles/roles";
import { endMembershipOn, leftNow, type ReleaseKind, releaseLeft, replaceStaff, withdrawEnd } from "./leaving";
import { cancelInvite, invite, inviteBack, listStaff, renewInvite, setStaffName, setStaffPhone } from "./staff";
import { normalisePhone } from "../../patients/patients";
import { inviteMessage } from "../../../lib/invite-message";
import { unsure } from "../../../lib/unsure";
import { logFailure } from "../../../lib/log";

export type ActionState = { error?: string; ok?: string; /** input name -> what is wrong there */ fields?: Record<string, string>; link?: string; message?: string; /** of the invited person: opens their chat */ phone?: string; back?: true; n?: number };

// ACCESS-01 (0214): the records officer opens signed records, so the desk roles stay apart from it.
const ROLE_CONFLICT = "Peran Perekam Medis tidak dapat digabung dengan BC, FO/Kasir atau CS Pusat. Pilih orang lain, atau cabut dulu peran yang satunya.";

const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengubah data staf ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang lalu coba lagi.",
  ERR_IDEMPOTENCY_CONFLICT: "Undangan untuk email ini masih menunggu.",
  ERR_ROLE_CONFLICT: ROLE_CONFLICT,
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
};

async function inContext<T>(f: FormData, fn: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<T>, say?: Record<string, string>): Promise<T | ActionState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: MESSAGES.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    return await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    if (e instanceof CommandError) return { error: say?.[e.code] ?? MESSAGES[e.code] ?? MESSAGES.ERR_FORBIDDEN };
    throw e;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string) : "");

// "Nomor HP (WhatsApp)": null when left empty, undefined when it is no number.
const phoneOf = (f: FormData): string | null | undefined => { const t = str(f, "phone").trim(); return t === "" ? null : normalisePhone(t) ?? undefined; };
const wibDay = (days = 0) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const longDay = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const INVITED = "Undangan untuk email ini masih menunggu. Kalau tautannya hilang, tekan Kirim Ulang di tab Undangan.";
const REGISTERED = "Email ini sudah terdaftar di klinik ini. Buka orangnya di Data Staf: pakai Ubah Peran kalau masih bekerja, atau Terima Kembali kalau sudah berhenti.";
const BAD_PHONE = "Nomor HP belum benar. Contoh: 081234567890.";

// Every wrong field of an invitation at once, each with its own sentence, in the order of the form.
const placeOf = (roles: Role[], branchIds: string[]) => ({
  roles: roles.length === 0 ? "Pilih minimal satu peran." : null,
  branches: branchIds.length === 0 && roles.some((r) => BRANCH_ROLES.includes(r)) ? "Pilih minimal satu cabang untuk peran ini." : null,
});
function wrongAt(checks: Record<string, string | null>): ActionState | null {
  const fields = Object.fromEntries(Object.entries(checks).filter((x): x is [string, string] => x[1] !== null));
  const said = Object.values(fields);
  return said.length === 0 ? null : { error: said.length === 1 ? said[0] : "Undangan belum dibuat. Perbaiki isian di bawah ini.", fields };
}

export async function inviteAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const email = str(f, "email").trim().toLowerCase();
  const name = str(f, "name").trim();
  const roles = f.getAll("roles").filter((r): r is Role => typeof r === "string" && (ROLES as readonly string[]).includes(r));
  const branchIds = f.getAll("branches").filter((b): b is string => typeof b === "string" && UUID.test(b));
  const phone = phoneOf(f);
  const wrong = wrongAt({
    name: name.length < 2 ? "Tulis namanya, paling sedikit 2 huruf." : name.length > 120 ? "Nama paling panjang 120 huruf." : null,
    email: /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) ? null : "Tulis alamat email yang lengkap, misalnya nama@contoh.id.",
    phone: phone === undefined ? BAD_PHONE : null,
    ...placeOf(roles, branchIds),
  });
  if (wrong || phone === undefined) return wrong ?? { error: BAD_PHONE };
  // The link is shown once: when its answer got lost, Kirim Ulang on the waiting invitation gives another.
  const r = await inContext(f, (db) => invite(db, { email, name, roles, branchIds, phone }), {
    ERR_IDEMPOTENCY_CONFLICT: INVITED,
    ERR_VERSION_CONFLICT: REGISTERED,
  }).catch((e): ActionState => ({ error: unsure("staf", e, "Undangan belum pasti dibuat. Lihat tab Undangan sebelum mengirim lagi.") }));
  if ("error" in r) return r.error === INVITED || r.error === REGISTERED ? { error: r.error, fields: { email: r.error } } : r as ActionState;
  revalidatePath("/staf");
  return { ok: `Undangan untuk ${name} dibuat. Kirim ke ${email}. Tautan hanya tampil sekali.`, ...(await linkOf((r as { token: string }).token, name, roles)), phone: phone ?? undefined };
}

// Terima Kembali on the record of somebody who left: role, branch and first day, then the same invitation as for a new person, to the same record.
export async function inviteBackAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  const roles = f.getAll("roles").filter((r): r is Role => typeof r === "string" && (ROLES as readonly string[]).includes(r));
  const branchIds = f.getAll("branches").filter((b): b is string => typeof b === "string" && UUID.test(b));
  const startOn = str(f, "start_on");
  if (!UUID.test(staffId)) return { error: MESSAGES.ERR_NOT_FOUND };
  const phone = phoneOf(f);
  const wrong = wrongAt({
    ...placeOf(roles, branchIds),
    start_on: !/^\d{4}-\d{2}-\d{2}$/.test(startOn) || startOn < wibDay() || startOn > wibDay(60) ? "Isi hari kerja pertama, dari hari ini sampai 60 hari ke depan." : null,
    phone: phone === undefined ? BAD_PHONE : null,
  });
  if (wrong || phone === undefined) return wrong ?? { error: BAD_PHONE };
  const r = await inContext(f, (db) => inviteBack(db, { staffId, roles, branchIds, startOn, phone }), {
    ERR_IDEMPOTENCY_CONFLICT: "Undangan untuk orang ini masih menunggu. Kalau tautannya hilang, tekan Kirim Ulang di tab Undangan.",
    ERR_VERSION_CONFLICT: "Orang ini masih terdaftar bekerja di sini. Muat ulang halaman.",
    ERR_FORBIDDEN: "Anda tidak dapat menerima kembali orang ini dengan peran itu. Minta Owner melakukannya.",
  }).catch((e): ActionState => ({ error: unsure("staf", e, "Undangan belum pasti dibuat. Lihat tab Undangan sebelum mengirim lagi.") }));
  if (!("token" in r)) return r;
  revalidatePath("/staf");
  return { ok: `Undangan untuk ${r.name} dibuat. Kirim ke ${r.email}. Tautan hanya tampil sekali.`, ...(await linkOf(r.token, r.name, roles, startOn)), phone: phone ?? undefined };
}

export async function setPhoneAction(p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  const phone = phoneOf(f);
  if (!UUID.test(staffId)) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  if (phone === undefined) return { error: BAD_PHONE, n: (p.n ?? 0) + 1 };
  const r = await keyed(p, f, "staff_phone_set", { staff: staffId, phone }, (db) => setStaffPhone(db, staffId, phone));
  if (r) return r;
  revalidatePath(`/staf/${staffId}`);
  return { ok: phone ? "Nomor HP disimpan." : "Nomor HP dikosongkan.", n: (p.n ?? 0) + 1 };
}

export async function setNameAction(p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  const seen = str(f, "seen");
  const name = str(f, "name").trim();
  const reason = str(f, "reason").trim();
  if (!UUID.test(staffId)) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  if (name.length < 2 || name.length > 120) return { error: "Tulis nama 2 sampai 120 huruf.", n: (p.n ?? 0) + 1 };
  if (reason.length < 5 || reason.length > 300) return { error: "Tulis alasannya, 5 sampai 300 huruf.", n: (p.n ?? 0) + 1 };
  const r = await keyed(p, f, "staff_name_set", { staff: staffId, seen, name, reason }, (db) => setStaffName(db, staffId, { seen, name, reason }), {
    name: "Tulis nama 2 sampai 120 huruf.",
    reason: "Tulis alasannya, 5 sampai 300 huruf.",
    same_name: "Nama ini sama dengan yang sekarang. Tulis nama yang benar.",
    name_moved: "Nama ini baru saja diubah orang lain. Muat ulang halaman untuk melihat nama yang sekarang, lalu ubah lagi bila masih perlu.",
  });
  if (r) return r;
  revalidatePath("/staf");
  revalidatePath(`/staf/${staffId}`);
  return { ok: "Nama diperbaiki.", n: (p.n ?? 0) + 1 };
}

// The link and the message of Salin Pesan; both stand in this one answer only.
async function linkOf(token: string, name: string, roles: Role[], startOn?: string | null) {
  const origin = process.env.APP_URL ?? "";
  const link = { link: `${origin}/undangan#${token}` };
  const rc = await requestContext();
  return { ...link, message: inviteMessage({ name, clinic: rc.kind === "ok" ? rc.active.clinic.name : undefined, ...link, authenticator: requiresTotp(roles), from: startOn ? longDay.format(new Date(`${startOn}T00:00:00Z`)) : undefined }), ...(startOn ? { back: true as const } : {}) };
}

// Kirim Ulang of a waiting or lapsed invitation (renewInvite). No revalidatePath: the row would be swapped for the new one and take the link with it.
export async function renewInviteAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return { error: MESSAGES.ERR_NOT_FOUND };
  const r = await inContext(f, (db) => renewInvite(db, id), {
    ERR_NOT_FOUND: "Undangan ini sudah tidak menunggu. Muat ulang halaman.",
    ERR_IDEMPOTENCY_CONFLICT: "Email ini sudah punya undangan lain yang masih menunggu. Muat ulang halaman.",
    ERR_VERSION_CONFLICT: "Orang ini sudah terdaftar sebagai staf klinik ini.",
  }).catch((e): ActionState => ({ error: unsure("staf", e, "Tautan baru belum pasti dibuat. Muat ulang halaman sebelum mencoba lagi.") }));
  if (!("token" in r)) return r;
  return { ok: `Tautan baru untuk ${r.name} dibuat. Kirim ke ${r.email}. Tautan yang lama tidak berlaku lagi.`, ...(await linkOf(r.token, r.name, r.roles, r.startOn)), phone: r.phone ?? undefined };
}

// Keyed session commands (HYG-AUDIT-49 m3, AGENTS.md "idempotency key on every … session command"): Batalkan undangan, Cabut Sesi /
// Cabut Semua Sesi and Tugaskan / Akhiri tugas carry the form's per-mount key through runCommand (no SQL change: the definers take no key).
// A retry with the same key replays the stored answer instead of running again. n follows the kasir rule (retry.ts): it moves after every
// known answer (success, refusal: the remounted form gets a fresh key) and stays after an unknown outcome or ERR_IDEMPOTENCY_CONFLICT.
const KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const KEYED_MESSAGES: Record<string, string> = { ...MESSAGES, ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE };
async function keyed(p: ActionState, f: FormData, command: string, body: Json, work: (db: pg.ClientBase) => Promise<unknown>, say?: Record<string, string>): Promise<ActionState | null> {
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
    const reason = (e as { reason?: string }).reason;
    if (known(e) && reason && say?.[reason]) return next({ error: say[reason] });
    if (known(e)) return next({ error: KEYED_MESSAGES[(e as CommandError).code] ?? MESSAGES.ERR_FORBIDDEN });
    if (!(e instanceof CommandError)) logFailure("staf: keyed action failed", e, { command });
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
  return { ok: session ? "Sesi dicabut. Perangkat itu keluar begitu halaman berikutnya dibuka." : "Semua sesi dicabut.", n: (p.n ?? 0) + 1 };
}

// HYG-AUDIT-117: ending access is never held up by open work (IAM-16), but the answer names what is left in that person's name, by the list
// of Pekerjaan yang Ditinggalkan. Read after the commit, so a failed read cannot undo the revocation.
async function leftBehindNote(f: FormData, staffId: string): Promise<string> {
  const r = await inContext(f, (db) => leftNow(db, staffId)).catch(() => null);
  if (!r || !("counts" in r) || r.counts.length === 0) return "";
  if (!r.first) return " Masih ada pekerjaan atas nama staf ini. Buka Pekerjaan yang Ditinggalkan di halaman staf ini untuk membaginya.";
  const day = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: r.first.timezone }).format(r.first.at);
  return ` Masih ada ${r.appointments} janji temu mendatang atas nama staf ini, terdekat ${day} di ${r.first.branch}. Buka Pekerjaan yang Ditinggalkan di halaman staf ini untuk mengganti petugasnya.`;
}

export async function endMembershipAction(p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  if (!UUID.test(staffId)) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  const r = await keyed(p, f, "staff_end_membership", { staff: staffId }, (db) => endMembership(db, staffId));
  if (r) return r;
  revalidatePath("/staf");
  return { ok: `Keanggotaan diakhiri. Semua sesinya dicabut.${await leftBehindNote(f, staffId)}`, n: (p.n ?? 0) + 1 };
}

// P28 (0241): an announced leave, taking it back, and handing over what is left in the person's name.
export async function endMembershipOnAction(p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  const day = str(f, "last_day");
  if (!UUID.test(staffId)) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { error: "Isi hari kerja terakhir.", n: (p.n ?? 0) + 1 };
  const r = await keyed(p, f, "staff_end_membership_on", { staff: staffId, day }, (db) => endMembershipOn(db, staffId, day), { last_day: "Hari kerja terakhir mulai hari ini sampai satu tahun ke depan." });
  if (r) return r;
  revalidatePath("/staf");
  return { ok: "Hari kerja terakhir disimpan. Staf ini masih bisa masuk sampai hari itu selesai.", n: (p.n ?? 0) + 1 };
}

export async function withdrawEndAction(p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  if (!UUID.test(staffId)) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  const r = await keyed(p, f, "staff_end_membership_withdraw", { staff: staffId }, (db) => withdrawEnd(db, staffId));
  if (r) return r;
  revalidatePath("/staf");
  return { ok: "Rencana keluar dibatalkan. Staf ini tetap bekerja seperti biasa.", n: (p.n ?? 0) + 1 };
}

export async function replaceStaffAction(p: ActionState, f: FormData): Promise<ActionState> {
  const appointment = str(f, "appointment");
  const to = str(f, "to");
  if (!UUID.test(appointment)) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  if (!UUID.test(to)) return { error: "Pilih petugas pengganti.", n: (p.n ?? 0) + 1 };
  const r = await keyed(p, f, "appointment_replace_staff", { appointment, to }, (db) => replaceStaff(db, appointment, to), {
    slot_taken: "Petugas itu baru saja terisi pada jam ini. Pilih yang lain atau ubah jadwalnya.",
    still_works_here: "Janji ini sudah punya petugas yang bekerja di cabang ini. Muat ulang halaman.",
    not_scheduled: "Janji ini sudah berjalan atau sudah lewat. Muat ulang halaman.",
  });
  if (r) return r;
  revalidatePath("/staf");
  revalidatePath("/jadwal");
  revalidatePath(`/jadwal/${appointment}`);
  return { ok: "Petugas diganti. Jam dan DP pasien tetap.", n: (p.n ?? 0) + 1 };
}

export async function releaseLeftAction(p: ActionState, f: FormData): Promise<ActionState> {
  const [staffId, branch, kind] = [str(f, "staff"), str(f, "branch"), str(f, "kind")];
  if (!UUID.test(staffId) || !UUID.test(branch) || !["chat", "lead", "followup"].includes(kind)) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  const r = await keyed(p, f, "staff_left_release", { staff: staffId, branch, kind }, (db) => releaseLeft(db, staffId, branch, kind as ReleaseKind), { nothing_left: "Sudah dikembalikan. Muat ulang halaman." });
  if (r) return r;
  revalidatePath("/staf");
  return { ok: "Dikembalikan ke daftar bersama. Rekan lain bisa mengambilnya.", n: (p.n ?? 0) + 1 };
}

// `branch`: only that branch of the role is taken away (staff_branch_set); empty: the role everywhere.
export async function removeRoleAction(p: ActionState, f: FormData): Promise<ActionState> {
  const staffId = str(f, "staff");
  const role = str(f, "role");
  const branch = str(f, "branch");
  if (!UUID.test(staffId) || !(ROLES as readonly string[]).includes(role) || (branch && !UUID.test(branch))) return { error: MESSAGES.ERR_NOT_FOUND, n: (p.n ?? 0) + 1 };
  const r = branch
    ? await keyed(p, f, "staff_branch_remove", { staff: staffId, role, branch }, (db) => setBranch(db, staffId, role as Role, branch, false))
    : await keyed(p, f, "staff_role_remove", { staff: staffId, role }, (db) => removeRole(db, staffId, role as Role));
  if (r) return r;
  revalidatePath(`/staf/${staffId}`);
  return { ok: `${branch ? "Cabang dicabut dari peran ini." : "Peran dicabut."}${await leftBehindNote(f, staffId)}`, n: (p.n ?? 0) + 1 };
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
    if (/^ERR_ROLE_CONFLICT\b/.test((e as { message?: string }).message ?? "")) return { error: ROLE_CONFLICT };
    if (/\bleave_planned\b/.test((e as { message?: string }).message ?? "")) return { error: "Staf ini punya hari kerja terakhir yang sudah direncanakan. Batalkan dulu, baru beri peran Owner atau Admin Pusat." };
    const msg = ROLE_SQLSTATE[(e as { code?: string }).code ?? ""];
    if (msg) return { error: msg };
    return { error: unsure("staf", e) };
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
