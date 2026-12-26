"use server";
// Kredensial actions (UX-3, PR-73, IAM-4; T-050): Tambah Kredensial (Owner, Admin Pusat), Verifikasi / Tolak
// (facility head; the Owner only when no other facility head may), Tangguhkan / Cabut. Each runs in the
// request's active context, refuses a stale context (two tabs), and carries the form's idempotency key;
// the database decides who may. An answer of the database bumps `n`, so the form renders a fresh key for the next attempt; a refusal before
// it and an unknown outcome keep `n`, so the same press is never carried out twice (HYG-AUDIT-95, kasir/retry.ts).
// verifyAloneAction (N07): the only Owner checks the facility head's permit themselves, with a file and a note.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { MAX_BYTES } from "../../../modules/compliance/compliance";
import { verifyCredentialAlone } from "../../../modules/org/licences/alone";
import { addCredentialFile } from "../../../modules/org/licences/files";
import { decideCredential, endCredential, recordCredential, type CredentialKind, type Profession } from "../../../modules/org/licences/licences";
import { CREDENTIAL_KINDS, PROFESSIONS } from "../../../modules/org/licences/schema";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { KIND_LABEL, KIND_PROFESSIONS, PERSONAL } from "./kredensial-labels";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { nAfter } from "../kasir/retry";

export type CredentialActionState = { error?: string; ok?: string; n?: number };

const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengubah izin staf ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan.",
  ERR_INVALID_INPUT: "Periksa kembali data izinnya.",
  ERR_VERSION_CONFLICT: "Izin ini sudah berubah, atau masih ada izin sejenis yang aktif. Muat ulang lalu coba lagi.",
  ERR_APPROVER_IS_REQUESTER: "Orang lain yang harus memeriksa izin ini, bukan pemegangnya, pencatatnya, atau yang mengundangnya.",
  ERR_CREDENTIAL_INVALID: "Izin praktik tenaga kesehatan tidak berlaku.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_INVALID_FILE: "Berkas harus PDF, PNG atau JPEG, paling besar 5 MB.",
  file_closed: "Izin ini sudah punya berkas atau sudah diputuskan. Muat ulang untuk melihat keadaannya.",
  // reasons of a refusal, more exact than its code
  already_replaced: "Izin lama ini sudah punya pengganti. Lihat di bagian Kredensial di halaman staf.",
  other_verifier: "Sekarang ada orang lain yang bisa memeriksa izin ini. Minta Penanggung Jawab Klinik lain atau Owner lain memeriksanya.",
  not_facility_head: "Periksa sendiri hanya untuk izin Penanggung Jawab Klinik di cabang ini.",
  certificate_therapist: "Sertifikat hanya untuk staf dengan peran Terapis. Catat STR dan izin praktik untuk peran lain.",
  not_needed: "Anda bisa memeriksa izin ini dengan tombol Verifikasi di halaman staf.",
  not_pending: "Izin ini sudah diputuskan atau sudah diganti. Muat ulang untuk melihat keadaannya.",
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const next = (p: CredentialActionState, s: CredentialActionState): CredentialActionState => ({ ...s, n: (p.n ?? 0) + 1 });

const stay = (p: CredentialActionState, error: string): CredentialActionState => ({ error, n: p.n ?? 0 });

// null: done. Otherwise the refusal, with the `n` the form goes on with.
async function inContext(p: CredentialActionState, f: FormData, fn: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0], key: string) => Promise<unknown>, says: Record<string, string> = {}): Promise<CredentialActionState | null> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: MESSAGES.ERR_INVALID_INPUT }); // only a remount draws a valid one
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, MESSAGES.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
    return null;
  } catch (e) {
    const n = nAfter(p, e);
    if (e instanceof CommandError) {
      const reason = (e as { reason?: string }).reason ?? "";
      return { error: says[reason] ?? MESSAGES[reason] ?? MESSAGES[e.code] ?? MESSAGES.ERR_FORBIDDEN, n };
    }
    return { error: unsure("kredensial", e, "Perubahan belum pasti tersimpan. Coba lagi, atau buka halaman staf untuk melihat keadaannya."), n };
  }
}

// The chosen file, null when none was chosen, or the refusal.
async function fileOf(f: FormData): Promise<{ fileName: string; content: Buffer } | null | string> {
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) return null;
  return file.size > MAX_BYTES ? "Berkas lebih dari 5 MB. Pilih berkas yang lebih kecil." : { fileName: file.name, content: Buffer.from(await file.arrayBuffer()) };
}

export async function recordCredentialAction(p: CredentialActionState, f: FormData): Promise<CredentialActionState> {
  const staffId = str(f, "staff_id");
  const kind = str(f, "kind") as CredentialKind;
  const profession = str(f, "profession") as Profession;
  const branchId = str(f, "branch_id") || null;
  const validFrom = str(f, "valid_from");
  const expiresOn = str(f, "expires_on") || null;
  const replaces = str(f, "replaces") || null;
  const number = str(f, "number");
  const issuer = str(f, "issuer");
  if (!UUID.test(staffId) || !CREDENTIAL_KINDS.includes(kind) || !PROFESSIONS.includes(profession) || !DATE.test(validFrom)
      || (expiresOn !== null && !DATE.test(expiresOn)) || (branchId !== null && !UUID.test(branchId)) || (replaces !== null && !UUID.test(replaces))
      || number.length < 3 || number.length > 60 || issuer.length < 3 || issuer.length > 120) {
    return stay(p, MESSAGES.ERR_INVALID_INPUT);
  }
  if (!PERSONAL.includes(kind) && (branchId === null || expiresOn === null)) return stay(p, "SIP, SIPP dan SIPA wajib punya cabang dan tanggal berakhir.");
  if (PERSONAL.includes(kind) && branchId !== null) return stay(p, MESSAGES.ERR_INVALID_INPUT);
  if (!KIND_PROFESSIONS[kind].includes(profession)) return stay(p, "Profesi tidak cocok dengan jenis izinnya.");
  if (expiresOn !== null && expiresOn < validFrom) return stay(p, "Tanggal berakhir tidak boleh sebelum tanggal mulai berlaku.");
  const file = await fileOf(f);
  if (typeof file === "string") return stay(p, file);
  // One transaction: a file the database refuses leaves no permit behind.
  const r = await inContext(p, f, async (db, key) => { const { credentialId } = await recordCredential(db, key, staffId, {
    kind, profession, number, issuer, scope: str(f, "scope") || null, branchId, validFrom, expiresOn,
    evidenceNote: str(f, "evidence_note") || null, replaces,
  }); if (file) await addCredentialFile(db, key, credentialId, file); }, { credential_exists: `Masih ada ${KIND_LABEL[kind]} aktif${PERSONAL.includes(kind) ? "" : " untuk cabang ini"}. Pilih ${KIND_LABEL[kind]} lama di Menggantikan.` });
  if (r) return r;
  revalidatePath(`/staf/${staffId}`);
  revalidatePath("/staf");
  return next(p, { ok: "Izin dicatat. Yang boleh memeriksanya sudah diberi tahu lewat lonceng." });
}

// Tambah Berkas on a permit that still waits and has none.
export async function addPermitFileAction(p: CredentialActionState, f: FormData): Promise<CredentialActionState> {
  const id = str(f, "id");
  const staffId = str(f, "staff_id");
  if (!UUID.test(id) || !UUID.test(staffId)) return stay(p, MESSAGES.ERR_NOT_FOUND);
  const file = await fileOf(f);
  if (typeof file === "string") return stay(p, file);
  if (!file) return stay(p, "Pilih foto atau berkas izinnya.");
  const r = await inContext(p, f, (db, key) => addCredentialFile(db, key, id, file));
  if (r) return r;
  revalidatePath(`/staf/${staffId}`);
  return next(p, { ok: "Berkas izin disimpan." });
}

export async function decideCredentialAction(p: CredentialActionState, f: FormData): Promise<CredentialActionState> {
  const id = str(f, "id");
  const staffId = str(f, "staff_id");
  const verdict = str(f, "verdict");
  const reason = str(f, "reason");
  if (!UUID.test(id) || !UUID.test(staffId) || (verdict !== "verified" && verdict !== "rejected")) return stay(p, MESSAGES.ERR_INVALID_INPUT);
  if (verdict === "rejected" && (reason.length < 3 || reason.length > 500)) return stay(p, "Tulis alasan penolakan (3 sampai 500 huruf).");
  const r = await inContext(p, f, (db, key) => decideCredential(db, key, id, verdict === "verified", verdict === "rejected" ? reason : null));
  if (r) return r;
  revalidatePath(`/staf/${staffId}`);
  revalidatePath("/staf");
  return next(p, { ok: verdict === "verified" ? "Izin diverifikasi." : "Izin ditolak." });
}

export async function endCredentialAction(p: CredentialActionState, f: FormData): Promise<CredentialActionState> {
  const id = str(f, "id");
  const staffId = str(f, "staff_id");
  const state = str(f, "state");
  const reason = str(f, "reason");
  if (!UUID.test(id) || !UUID.test(staffId) || (state !== "suspended" && state !== "revoked")) return stay(p, MESSAGES.ERR_INVALID_INPUT);
  if (reason.length < 3 || reason.length > 500) return stay(p, "Tulis alasannya (3 sampai 500 huruf).");
  const r = await inContext(p, f, (db, key) => endCredential(db, key, id, state, reason));
  if (r) return r;
  revalidatePath(`/staf/${staffId}`);
  revalidatePath("/staf");
  return next(p, { ok: state === "suspended" ? "Izin ditangguhkan." : "Izin dicabut." });
}

export async function verifyAloneAction(p: CredentialActionState, f: FormData): Promise<CredentialActionState> {
  const id = str(f, "id");
  const staffId = str(f, "staff_id");
  const note = str(f, "note");
  const file = f.get("file");
  if (!UUID.test(id) || !UUID.test(staffId)) return stay(p, MESSAGES.ERR_NOT_FOUND);
  if (!(file instanceof File) || file.size === 0) return stay(p, "Pilih foto atau berkas izinnya.");
  if (file.size > MAX_BYTES) return stay(p, "Berkas lebih dari 5 MB. Pilih berkas yang lebih kecil.");
  if (note.length < 10 || note.length > 500) return stay(p, "Tulis catatan pemeriksaan, 10 sampai 500 huruf.");
  if (str(f, "agree") !== "ya") return stay(p, "Centang pernyataan bahwa izinnya sudah Anda cocokkan.");
  const content = Buffer.from(await file.arrayBuffer());
  const r = await inContext(p, f, (db, key) => verifyCredentialAlone(db, key, id, { fileName: file.name, content, note }));
  if (r) return r;
  revalidatePath(`/staf/${staffId}`);
  revalidatePath("/staf");
  return next(p, { ok: "Izin dinyatakan sudah diperiksa dan langsung berlaku." });
}
