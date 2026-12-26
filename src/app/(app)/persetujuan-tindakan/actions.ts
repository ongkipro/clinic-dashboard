"use server";
// Persetujuan Tindakan actions (UX-39, PR-11, CLIN-022; T-054): Tanda Tangani (the patient's or guardian's
// signature over the text shown), Tarik Persetujuan, and the examining doctor's contraindication review. Each
// refuses a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key (rotated
// after every answer: n), and lets the database decide authority and validity.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { captureConsent, type GuardianRelation, reviewContraindication, withdrawConsent } from "../../../modules/clinical/consent/consent";
import { endRefusal, refuseTreatment } from "../../../modules/clinical/consent/refusal";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { nAfter } from "../kasir/retry";

export type ConsentFormState = { error?: string; ok?: string; n?: number };

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya dokter atau perawat cabang ini yang mencatat persetujuan tindakan.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Rencana atau kunjungan sudah berubah. Muat ulang halaman, lalu bacakan teks yang baru.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, string> = {
  plan_changed: "Rencana berubah setelah teks ditampilkan. Muat ulang halaman dan bacakan teks yang baru sebelum tanda tangan.",
  not_explained: "Tanda tangan menunggu dokter mengonfirmasi bahwa teksnya sudah dijelaskan. Minta dokter menekan Saya Sudah Menjelaskan.",
  guardian_required: "Pasien di bawah 18 tahun atau bayi: persetujuan ditandatangani wali.",
  signature: "Tanda tangan belum terbaca. Minta pasien menandatangani di kotak, lalu simpan lagi.",
  empty_plan: "Tidak ada item yang perlu ditandatangani dalam rencana ini.",
  items: "Pilih tindakan yang ditolak.",
  reason: "Tulis alasan pasien (3 sampai 500 huruf).",
  item_started: "Tindakan yang dipilih sudah dimulai, jadi tidak dapat ditolak lagi. Hentikan dari Ruang Tindakan.",
  visit_closed: "Kunjungan sudah selesai. Persetujuan dan penolakan tidak dapat diubah.",
  refusal_not_active: "Penolakan ini sudah berakhir. Muat ulang halaman.",
  consent_not_active: "Persetujuan ini sudah tidak berlaku. Muat ulang halaman.",
};
const next = (p: ConsentFormState, s: ConsentFormState): ConsentFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-95: a refusal before the database call keeps n and so the key (unused, or the one to keep after an unknown outcome).
const stay = (p: ConsentFormState, s: ConsentFormState): ConsentFormState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("persetujuan-tindakan", e);
};
async function run(p: ConsentFormState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<unknown>): Promise<ConsentFormState> {
  const key = str(f, "key");
  const visit = str(f, "visit");
  if (!UUID.test(key) || !UUID.test(visit)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    return { error: message(e), n: nAfter(p, e) };
  }
  revalidatePath(`/persetujuan-tindakan/${visit}`);
  revalidatePath("/persetujuan-tindakan");
  return next(p, { ok });
}

// The signature arrives as a PNG data URL from the pad; the bytes are checked here and by the database.
export async function captureAction(p: ConsentFormState, f: FormData): Promise<ConsentFormState> {
  const plan = str(f, "plan");
  const hash = str(f, "hash");
  const sig = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(str(f, "signature"));
  if (!UUID.test(plan) || !/^[0-9a-f]{64}$/.test(hash)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!sig) return stay(p, { error: REASON.signature });
  const signer = str(f, "signer") === "guardian" ? "guardian" : "patient";
  return run(p, f, "Persetujuan tercatat.", (db, key) => captureConsent(db, key, {
    visitId: str(f, "visit"), planId: plan, signer, expectedHash: hash, signature: Buffer.from(sig[1], "base64"),
    ...(signer === "guardian" ? { guardianName: str(f, "guardian_name"), guardianRelation: str(f, "guardian_relation") as GuardianRelation, guardianText: str(f, "guardian_text") } : {}),
  }));
}

// Pasien Menolak: the text shown is posted and hashed here, and the database compares it with the text it builds itself. A form posts line ends as CRLF.
export async function refuseAction(p: ConsentFormState, f: FormData): Promise<ConsentFormState> {
  const plan = str(f, "plan");
  const items = f.getAll("item").filter((x): x is string => typeof x === "string" && UUID.test(x));
  const reason = str(f, "reason");
  const shown = typeof f.get("shown") === "string" ? (f.get("shown") as string).replace(/\r\n/g, "\n") : "";
  const sig = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(str(f, "signature"));
  if (!UUID.test(plan) || !shown) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (items.length === 0) return stay(p, { error: REASON.items });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason });
  if (!sig) return stay(p, { error: REASON.signature });
  const signer = str(f, "signer") === "guardian" ? "guardian" : "patient";
  return run(p, f, "Penolakan tercatat. Tindakan yang ditolak tidak dapat dimulai.", (db, key) => refuseTreatment(db, key, {
    visitId: str(f, "visit"), planId: plan, items, reason, shown, signer, signature: Buffer.from(sig[1], "base64"),
    ...(signer === "guardian" ? { guardianName: str(f, "guardian_name"), guardianRelation: str(f, "guardian_relation") as GuardianRelation } : {}),
  }));
}

export async function endRefusalAction(p: ConsentFormState, f: FormData): Promise<ConsentFormState> {
  const consent = str(f, "consent");
  const reason = str(f, "reason");
  if (!UUID.test(consent)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3) return stay(p, { error: "Tulis keterangan pasien (minimal 3 huruf)." });
  return run(p, f, "Penolakan berakhir. Minta persetujuan sebelum tindakan dimulai.", (db, key) => endRefusal(db, key, str(f, "visit"), consent, reason));
}

export async function withdrawAction(p: ConsentFormState, f: FormData): Promise<ConsentFormState> {
  const consent = str(f, "consent");
  const reason = str(f, "reason");
  if (!UUID.test(consent)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3) return stay(p, { error: "Tulis alasan penarikan (minimal 3 huruf)." });
  return run(p, f, "Persetujuan ditarik.", (db, key) => withdrawConsent(db, key, consent, reason));
}

export async function reviewAction(p: ConsentFormState, f: FormData): Promise<ConsentFormState> {
  const exam = str(f, "exam");
  const item = str(f, "item");
  const decision = str(f, "decision");
  if (!UUID.test(exam) || !UUID.test(item) || (decision !== "cleared" && decision !== "blocked")) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const reason = str(f, "reason") || null;
  if (decision === "blocked" && !reason) return stay(p, { error: "Tulis alasan kontraindikasi." });
  return run(p, f, decision === "cleared" ? "Kontraindikasi dinyatakan aman." : "Item ditahan karena kontraindikasi.",
    (db, key) => reviewContraindication(db, key, exam, item, decision, reason));
}
