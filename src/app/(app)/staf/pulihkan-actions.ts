"use server";
// Pulihkan Akses (IAM-15; migration 0181): the Owner, after a TOTP step-up and an in-person identity check, issues a one-time recovery
// link for one staff member, or cancels the open one. Both are keyed commands (runCommand) in the request's active context; the database
// decides who may (Owner only, never their own account, never an Owner account or an account used outside this clinic). The token is
// shown once, in this answer only: a replay of the same key cannot show it again (only its hash is stored).
import type pg from "pg";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "../../../auth/instance";
import { askHelp, cancelRecovery, issueRecovery, newRecoveryToken, RECOVERY_MINUTES, recoveryPath } from "../../../auth/recovery";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError, runCommand } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { known, nAfter } from "../kasir/retry";

export type RecoveryState = { error?: string; ok?: string; link?: string; n?: number };

const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner yang dapat memulihkan akses staf, dan tidak untuk akunnya sendiri.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_NOT_FOUND: "Staf tidak ditemukan atau keanggotaannya sudah berakhir.",
  ERR_VERSION_CONFLICT: "Masih ada tautan pemulihan yang berlaku untuk staf ini. Batalkan dulu untuk membuat yang baru.",
  ERR_INVALID_INPUT: "Periksa kembali isian pemulihan akses.",
  ERR_RECOVERY_OWNER: "Akun Owner dipulihkan lewat KlinikMu (Pemilik Platform), bukan dari halaman ini.",
  ERR_RECOVERY_SHARED_ACCOUNT: "Akun ini juga dipakai di klinik lain atau di konsol KlinikMu. Pemulihannya lewat KlinikMu.",
  ERR_STEP_UP_REQUIRED: "Masukkan kode autentikator 6 digit yang masih berlaku untuk verifikasi ulang.",
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASONS: Record<string, string> = {
  new_email: "Email baru belum benar. Contoh: staf@klinik.id.",
  same_email: "Email baru sama dengan yang sekarang. Kosongkan kalau emailnya tidak diganti.",
  email_taken: "Email ini tidak bisa dipakai. Minta alamat email lain.",
  return_first: "Staf ini belum bekerja kembali. Ganti emailnya setelah undangan kembalinya diterima.",
};
const UNKNOWN = "Perubahan belum pasti tersimpan. Coba lagi, atau muat ulang untuk melihat keadaannya.";

const KEY = /^[A-Za-z0-9_.:-]{8,128}$/;

async function keyed<T extends { [k: string]: string }>(
  p: RecoveryState, f: FormData, command: string, body: { [k: string]: string }, work: (db: pg.ClientBase) => Promise<T>,
  before?: () => Promise<RecoveryState | null>,
): Promise<{ state: RecoveryState } | { result: T; replayed: boolean }> {
  const next = (s: RecoveryState) => ({ state: { ...s, n: (p.n ?? 0) + 1 } });
  const key = str(f, "key");
  if (!KEY.test(key)) return next({ error: "Formulir kedaluwarsa. Muat ulang halaman." });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "owner") return next({ error: MESSAGES.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return next({ error: STALE_CONTEXT });
  const refused = before ? await before() : null;
  if (refused) return next(refused);
  try {
    const out = await withTenantContext(await appPool(), rc.active.context, (db) => runCommand<T>(db, { command, key, body }, work));
    if (!out.ok) throw out.error;
    return { result: out.result, replayed: out.replayed };
  } catch (e) {
    const reason = (e as { reason?: string }).reason;
    if (known(e)) return next({ error: (reason && REASONS[reason]) || MESSAGES[(e as CommandError).code] || MESSAGES.ERR_FORBIDDEN });
    return { state: { error: e instanceof CommandError ? MESSAGES[e.code] : unsure(`staf ${command}`, e, UNKNOWN), n: nAfter(p, e) } };
  }
}

export async function issueRecoveryAction(p: RecoveryState, f: FormData): Promise<RecoveryState> {
  const next = (s: RecoveryState): RecoveryState => ({ ...s, n: (p.n ?? 0) + 1 });
  const staffId = str(f, "staff");
  const note = str(f, "note");
  const newEmail = str(f, "new_email").toLowerCase() || null;
  if (!UUID.test(staffId)) return next({ error: MESSAGES.ERR_NOT_FOUND });
  if (f.get("identity_checked") !== "ya") return next({ error: "Centang dulu bahwa Anda sudah memeriksa identitas orangnya secara langsung." });
  if (note.length < 10 || note.length > 300) return next({ error: "Tulis catatan pemeriksaan identitas (10 sampai 300 huruf)." });
  if (newEmail && (newEmail.length > 254 || !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(newEmail))) return next({ error: REASONS.new_email });
  const code = str(f, "totp_code").replace(/\s/g, "");
  const token = newRecoveryToken();
  let proof: unknown = null;
  const r = await keyed<{ grant: string }>(p, f, "account_recovery_issue", newEmail ? { staff: staffId, note, new_email: newEmail } : { staff: staffId, note },
    async (db) => ({ grant: await issueRecovery(db, proof, staffId, note, token, newEmail) }),
    async () => {
      const h = await headers();
      const auth = await getAuth();
      // Review Nit-1: a retry of the same request re-sends a code already spent; the proof the first attempt stamped (≤ 10 min) still
      // stands, so the retry reaches runCommand and gets the replay answer instead of a step-up refusal.
      proof = (code ? await auth.stepUp(h, code) : null) ?? (await auth.freshStepUp(h));
      return proof ? null : { error: MESSAGES.ERR_STEP_UP_REQUIRED };
    });
  if ("state" in r) return r.state;
  // No revalidatePath here: re-rendering the detail would swap this sheet for the open-link row and unmount it, losing the link that
  // is shown only in this answer (W21 browser run). The detail shows the open link (and Batalkan) on the next load.
  if (r.replayed) return next({ ok: "Tautan pemulihan sudah dibuat sebelumnya dan tidak bisa ditampilkan lagi. Batalkan tautan itu, lalu buat yang baru." });
  return next({
    ok: `Tautan pemulihan dibuat. Berlaku ${RECOVERY_MINUTES} menit, sekali pakai, dan hanya tampil sekarang.${newEmail ? ` Setelah tautan dipakai, ia masuk dengan email ${newEmail}.` : ""}`,
    link: `${process.env.APP_URL ?? ""}${recoveryPath(token)}`,
  });
}

// Minta Bantuan KlinikMu (0415): opens nothing. KlinikMu checks the person first, and two people there decide.
export async function askHelpAction(p: RecoveryState, f: FormData): Promise<RecoveryState> {
  const next = (s: RecoveryState): RecoveryState => ({ ...s, n: (p.n ?? 0) + 1 });
  const staffId = str(f, "staff");
  const note = str(f, "note");
  if (!UUID.test(staffId)) return next({ error: MESSAGES.ERR_NOT_FOUND });
  if (note.length < 10 || note.length > 300) return next({ error: "Tulis apa yang terjadi (10 sampai 300 huruf)." });
  const r = await keyed<{ request: string }>(p, f, "account_recovery_help_ask", { staff: staffId, note }, async (db) => ({ request: await askHelp(db, staffId, note) }));
  if ("state" in r) return r.state.error === MESSAGES.ERR_VERSION_CONFLICT ? { ...r.state, error: "Permintaan untuk akun ini sudah ada dan sedang diperiksa KlinikMu." } : r.state;
  revalidatePath(`/staf/${staffId}`);
  return next({ ok: "Permintaan dikirim ke KlinikMu." });
}

export async function cancelRecoveryAction(p: RecoveryState, f: FormData): Promise<RecoveryState> {
  const next = (s: RecoveryState): RecoveryState => ({ ...s, n: (p.n ?? 0) + 1 });
  const grantId = str(f, "grant");
  const staffId = str(f, "staff");
  if (!UUID.test(grantId) || !UUID.test(staffId)) return next({ error: MESSAGES.ERR_NOT_FOUND });
  const r = await keyed<{ state: string }>(p, f, "account_recovery_cancel", { grant: grantId },
    async (db) => ({ state: await cancelRecovery(db, grantId) }));
  if ("state" in r) return r.state.error === MESSAGES.ERR_NOT_FOUND ? { ...r.state, error: "Tautan pemulihan sudah tidak berlaku." } : r.state;
  revalidatePath(`/staf/${staffId}`);
  return next({ ok: r.result.state === "expired" ? "Tautan pemulihan sudah kedaluwarsa." : "Tautan pemulihan dibatalkan." });
}
