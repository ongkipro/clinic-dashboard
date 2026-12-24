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
import { MAX_BYTES } from "../../../modules/compliance/compliance";
import { verifyCredentialAlone } from "../../../modules/org/licences/alone";
import { decideCredential, endCredential, recordCredential, type CredentialKind, type Profession } from "../../../modules/org/licences/licences";
import { CREDENTIAL_KINDS, PROFESSIONS } from "../../../modules/org/licences/schema";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { KIND_LABEL, KIND_PROFESSIONS } from "./kredensial-labels";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { nAfter } from "../kasir/retry";

export type CredentialActionState = { error?: string; ok?: string; n?: number };

const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak punya akses untuk tindakan ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan.",
  ERR_INVALID_INPUT: "Periksa kembali isian kredensial.",
  ERR_VERSION_CONFLICT: "Kredensial sudah berubah atau masih ada yang aktif. Muat ulang lalu coba lagi.",
  ERR_APPROVER_IS_REQUESTER: "Pemegang, pencatat atau pengundang tidak boleh memverifikasi kredensial ini.",
  ERR_CREDENTIAL_INVALID: "Izin praktik tenaga kesehatan tidak berlaku.",
  ERR_TENANT_SUSPENDED: "Klinik sedang ditangguhkan; tindakan ini belum bisa dilakukan.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi berbeda. Muat ulang halaman untuk melihat keadaannya.",
  ERR_INVALID_FILE: "Berkas harus PDF, PNG atau JPEG, paling besar 5 MB.",
  // reasons of a refusal, more exact than its code
  already_replaced: "Izin lama ini sudah punya pengganti. Buka daftar kredensial staf untuk melihatnya.",
  other_verifier: "Sekarang ada orang lain yang bisa memeriksa izin ini. Minta Penanggung Jawab Klinik lain atau Owner lain memeriksanya.",
  not_facility_head: "Periksa sendiri hanya untuk izin Penanggung Jawab Klinik di cabang ini.",
  not_needed: "Anda bisa memeriksa izin ini dengan tombol Verifikasi di halaman staf.",
  not_pending: "Izin ini sudah diputuskan atau sudah diganti. Muat ulang untuk melihat keadaannya.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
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
    console.error("kredensial: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Perubahan belum pasti tersimpan. Coba lagi, atau buka halaman staf untuk melihat keadaannya.", n };
  }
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
  if (kind !== "str" && (branchId === null || expiresOn === null)) return stay(p, "SIP, SIPP dan SIPA wajib punya cabang dan tanggal berakhir.");
  if (kind === "str" && branchId !== null) return stay(p, MESSAGES.ERR_INVALID_INPUT);
  if (!KIND_PROFESSIONS[kind].includes(profession)) return stay(p, "Profesi tidak cocok dengan jenis kredensial.");
  if (expiresOn !== null && expiresOn < validFrom) return stay(p, "Tanggal berakhir tidak boleh sebelum tanggal mulai berlaku.");
  const r = await inContext(p, f, (db, key) => recordCredential(db, key, staffId, {
    kind, profession, number, issuer, scope: str(f, "scope") || null, branchId, validFrom, expiresOn,
    evidenceNote: str(f, "evidence_note") || null, replaces,
  }), { credential_exists: `Masih ada ${KIND_LABEL[kind]} aktif${kind === "str" ? "" : " untuk cabang ini"}. Pilih ${KIND_LABEL[kind]} lama di Menggantikan.` });
  if (r) return r;
  revalidatePath(`/staf/${staffId}`);
  revalidatePath("/staf");
  return next(p, { ok: "Kredensial dicatat dan menunggu pemeriksaan. Buka halaman staf untuk melihat siapa yang memeriksanya." });
}

export async function decideCredentialAction(p: CredentialActionState, f: FormData): Promise<CredentialActionState> {
  const id = str(f, "id");
  const staffId = str(f, "staff_id");
  const verdict = str(f, "verdict");
  const reason = str(f, "reason");
  if (!UUID.test(id) || !UUID.test(staffId) || (verdict !== "verified" && verdict !== "rejected")) return stay(p, MESSAGES.ERR_INVALID_INPUT);
  if (verdict === "rejected" && (reason.length < 3 || reason.length > 500)) return stay(p, "Tulis alasan penolakan (3–500 karakter).");
  const r = await inContext(p, f, (db, key) => decideCredential(db, key, id, verdict === "verified", verdict === "rejected" ? reason : null));
  if (r) return r;
  revalidatePath(`/staf/${staffId}`);
  revalidatePath("/staf");
  return next(p, { ok: verdict === "verified" ? "Kredensial diverifikasi." : "Kredensial ditolak." });
}

export async function endCredentialAction(p: CredentialActionState, f: FormData): Promise<CredentialActionState> {
  const id = str(f, "id");
  const staffId = str(f, "staff_id");
  const state = str(f, "state");
  const reason = str(f, "reason");
  if (!UUID.test(id) || !UUID.test(staffId) || (state !== "suspended" && state !== "revoked")) return stay(p, MESSAGES.ERR_INVALID_INPUT);
  if (reason.length < 3 || reason.length > 500) return stay(p, "Tulis alasannya (3–500 karakter).");
  const r = await inContext(p, f, (db, key) => endCredential(db, key, id, state, reason));
  if (r) return r;
  revalidatePath(`/staf/${staffId}`);
  revalidatePath("/staf");
  return next(p, { ok: state === "suspended" ? "Kredensial ditangguhkan." : "Kredensial dicabut." });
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
