"use server";
// Ajukan Koreksi Metode and Tarik Pengajuan (0356). The database decides who may ask and until when; the form's key is rotated after every known answer.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { str, UUID } from "../../../../../../lib/form";
import { unsure } from "../../../../../../lib/unsure";
import { cancelApproval } from "../../../../../../modules/approvals/approvals";
import { CORRECTABLE, type CorrectableMethod, correctMethod } from "../../../../../../modules/cashier/corrections/corrections";
import { cardDetails } from "../../../../../../modules/cashier/kasir/tender";
import { STALE_CONTEXT, staleContext } from "../../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../../../modules/vendor/profile/profile";
import { known } from "../../../retry";
import { CORRECTION_BLOCKED } from "../../correction";

export type CorrectionFormState = { error?: string; ok?: string; n?: number; fields?: Record<string, string> };
const QRIS_REF = /^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$/;
const QRIS = "Isi nomor referensi QRIS (RRN atau ID transaksi), 6 sampai 60 huruf atau angka.";
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengajukan koreksi metode.", ERR_NOT_FOUND: "Pembayaran tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Pembayaran ini sudah berubah. Muat ulang halaman.", ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka atau sedang ditangguhkan. Hubungi Owner.", ERR_IDEMPOTENCY_CONFLICT: "Formulir ini sudah dikirim dengan isi lain. Muat ulang halaman, lalu periksa hasilnya.",
  ERR_NOT_AVAILABLE: "Metode ini dimatikan di Pengaturan › Uang & Kasir.",
};
const REASON: Record<string, string> = {
  "an approval for this subject is already pending or granted": "Ini sudah diajukan. Tunggu keputusannya di Persetujuan.",
  ...CORRECTION_BLOCKED,
  "only the cashier who took this payment": "Hanya kasir yang menerima pembayaran ini yang dapat mengajukan koreksinya.",
  "request for another branch": "Pindah ke cabang pembayaran ini dulu, lalu ajukan lagi.",
  correction_pending: "Koreksi pembayaran ini sudah diajukan dan menunggu keputusan.",
  correction_reason: "Tulis alasan, 3 sampai 500 huruf.", method: "Pilih metode yang benar, berbeda dari yang tercatat.", details: "Rincian metode bayarnya belum benar. Periksa lagi.",
  qris_reference: QRIS, qris_reference_used: "Nomor referensi QRIS ini sudah tercatat untuk pembayaran lain. Periksa lagi di aplikasi QRIS klinik.",
  card_instalment: "Cicilan kartu hanya untuk kartu kredit di mesin EDC: 3, 6 atau 12 bulan.",
  promo_method: "Tagihan ini memakai kode promo yang minta cara bayar tertentu, jadi metodenya tidak bisa diganti dengan yang ini.",
};
const stay = (p: CorrectionFormState, s: CorrectionFormState): CorrectionFormState => ({ ...s, n: p.n ?? 0 });
const next = (p: CorrectionFormState, s: CorrectionFormState): CorrectionFormState => ({ ...s, n: (p.n ?? 0) + 1 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("koreksi metode", e, "Pengajuan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.");
};
async function run(p: CorrectionFormState, f: FormData, ok: string, fn: (db: Db) => Promise<unknown>): Promise<CorrectionFormState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  try {
    await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    return known(e) ? next(p, { error: message(e) }) : { error: message(e), n: p.n ?? 0 }; // unknown outcome: the same key again
  }
  revalidatePath("/kasir", "layout");
  revalidatePath("/persetujuan");
  return next(p, { ok });
}

export async function correctMethodAction(p: CorrectionFormState, f: FormData): Promise<CorrectionFormState> {
  const payment = str(f, "payment"), key = str(f, "key"), method = str(f, "method") as CorrectableMethod, reason = str(f, "reason");
  if (!UUID.test(payment) || !UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (!CORRECTABLE.includes(method)) return stay(p, { error: "Pilih metode yang benar.", fields: { method: "Pilih metode yang benar." } });
  const ref = str(f, "reference").slice(0, 60);
  const qris = ref.replace(/\s+/g, "");
  if (method === "qris_manual" && !QRIS_REF.test(qris)) return stay(p, { error: QRIS, fields: { reference: QRIS } });
  if (reason.length < 3) return stay(p, { error: REASON.correction_reason, fields: { reason: REASON.correction_reason } });
  const details = method === "qris_manual" ? { reference: qris } : method === "cash" ? {} : { ...cardDetails(method, str(f, "card_type"), str(f, "instalment_months")), ...(ref ? { reference: ref } : {}) };
  return run(p, f, "Koreksi diajukan. Manajer atau Owner memeriksanya di Persetujuan. Sampai disetujui, metodenya tetap seperti tercatat.", (db) => correctMethod(db, key, payment, { method, details, reason }));
}

export async function withdrawCorrectionAction(p: CorrectionFormState, f: FormData): Promise<CorrectionFormState> {
  const approval = str(f, "approval");
  if (!UUID.test(approval)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, "Pengajuan ditarik. Metodenya tetap seperti tercatat.", (db) => cancelApproval(db, approval));
}
