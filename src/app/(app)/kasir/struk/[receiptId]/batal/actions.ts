"use server";
// Ajukan Pembatalan and Tarik Pengajuan (0490). The database decides who may ask and until when; the form's key is rotated after every known answer.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { str, UUID } from "../../../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../../../lib/refusal-text";
import { unsure } from "../../../../../../lib/unsure";
import { cancelApproval } from "../../../../../../modules/approvals/approvals";
import { cancelPayment } from "../../../../../../modules/cashier/corrections/corrections";
import { STALE_CONTEXT, staleContext } from "../../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../../../modules/vendor/profile/profile";
import { known } from "../../../retry";
import { CANCEL_BLOCKED } from "../../correction";

export type CancelFormState = { error?: string; ok?: string; n?: number; fields?: Record<string, string>; values?: Record<string, string> };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk membatalkan pembayaran.", ERR_NOT_FOUND: "Struk tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Pembayaran ini sudah berubah. Muat ulang halaman.", ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED, ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, string> = {
  "an approval for this subject is already pending or granted": "Ini sudah diajukan. Tunggu keputusannya di Persetujuan.",
  ...CANCEL_BLOCKED,
  "only the cashier who took this payment": "Hanya kasir yang menerima pembayaran ini yang dapat mengajukan pembatalannya.",
  "request for another branch": "Pindah ke cabang pembayaran ini dulu, lalu ajukan lagi.",
  cancel_pending: "Pembatalan struk ini sudah diajukan dan menunggu keputusan.",
  cancel_reason: "Tulis alasan, 3 sampai 500 huruf.",
};
const stay = (p: CancelFormState, s: CancelFormState): CancelFormState => ({ ...s, n: p.n ?? 0 });
const next = (p: CancelFormState, s: CancelFormState): CancelFormState => ({ ...s, n: (p.n ?? 0) + 1 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("pembatalan pembayaran", e, "Pengajuan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.");
};
async function run(p: CancelFormState, f: FormData, ok: string, fn: (db: Db) => Promise<unknown>): Promise<CancelFormState> {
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

export async function cancelPaymentAction(p: CancelFormState, f: FormData): Promise<CancelFormState> {
  const receipt = str(f, "receipt"), key = str(f, "key"), reason = str(f, "reason");
  if (!UUID.test(receipt) || !UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3) return stay(p, { error: REASON.cancel_reason, fields: { reason: REASON.cancel_reason } });
  return run(p, f, "Pembatalan diajukan. Manajer atau Owner memutuskannya di Persetujuan. Sampai disetujui, pembayaran tetap tercatat.", (db) => cancelPayment(db, key, receipt, reason));
}

export async function withdrawCancelAction(p: CancelFormState, f: FormData): Promise<CancelFormState> {
  const approval = str(f, "approval");
  if (!UUID.test(approval)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, "Pengajuan ditarik. Pembayaran tetap tercatat.", (db) => cancelApproval(db, approval));
}
