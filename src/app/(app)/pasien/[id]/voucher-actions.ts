"use server";
// Beri Voucher, Tarik Voucher (q-market-5) and Diajak oleh (q-market-7) on the patient. The database holds the limits, the patient and the referral; an unknown
// outcome keeps the key, so a second press replays.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type pg from "pg";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { recordReferral, REFERRAL_REFUSAL } from "../../../../modules/crm/referrals/referrals";
import { isPatientSource } from "../../../../modules/crm/sources/labels";
import { recordSource } from "../../../../modules/crm/sources/sources";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { giveVoucher, patientVouchers, thankReferral, thanksText, type VoucherReason, withdrawVoucher } from "../../../../modules/promo/vouchers";
import { rupiahOf } from "../../../../modules/settings/spec";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { known } from "../../kasir/retry";

export type VoucherFormState = { error?: string; ok?: string; n?: number; values?: Record<string, string>; branches?: string[] };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk ini. Minta manajer cabang.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  voucher_limit: "Di atas batas manajer. Minta Owner yang memberi voucher ini.",
  voucher_date: "Pilih tanggal berlaku dari hari ini sampai paling lama satu tahun.",
  voucher_reason: "Pilih alasannya. Untuk Lainnya, tulis keterangan minimal 3 huruf.",
  voucher_used: "Voucher ini sudah dipakai, jadi tidak bisa ditarik.",
  voucher_of_owner: "Voucher ini diberikan Owner. Hanya Owner yang bisa menariknya.",
  referral_not_ready: "Teman yang diajak belum datang dan membayar, atau belum setuju pengajaknya diberi tahu.",
};
const VOUCHER_THANKED = "Ucapan terima kasih untuk ajakan ini sudah diberikan.";

// `valid`: the form reads; a refusal before the database call keeps the key (HYG-AUDIT-95), so a voucher whose answer was lost is not given twice.
async function run(p: VoucherFormState, f: FormData, valid: boolean, work: (db: pg.ClientBase, key: string, patient: string) => Promise<string>, copy: Record<string, string>, refresh = true): Promise<VoucherFormState> {
  const values = Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$") && k !== "key")) as Record<string, string>;
  const kept = { values, branches: f.getAll("branch").filter((x): x is string => typeof x === "string") };
  const next = (s: VoucherFormState): VoucherFormState => ({ ...s, n: (p.n ?? 0) + 1 });
  const stay = (s: VoucherFormState): VoucherFormState => ({ ...s, n: p.n ?? 0 });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay({ error: COPY.ERR_FORBIDDEN, ...kept });
  if (staleContext(f, rc.active.context)) return stay({ error: STALE_CONTEXT, ...kept });
  const key = str(f, "key");
  const patient = refresh ? str(f, "patient") : "";
  if (!UUID.test(key)) return next({ error: COPY.ERR_INVALID_INPUT, ...kept });
  if (!valid || (refresh && !UUID.test(patient))) return stay({ error: copy.invalid ?? COPY.ERR_INVALID_INPUT, ...kept });
  let ok: string;
  try {
    ok = await withTenantContext(await appPool(), rc.active.context, (db) => work(db, key, patient));
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return next({ error: "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.", ...kept });
    if (e instanceof CommandError) {
      const s = { error: copy[(e as { reason?: string }).reason ?? ""] ?? COPY[(e as { reason?: string }).reason ?? ""] ?? copy[e.code] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, ...kept };
      return (known(e) ? next : stay)(s);
    }
    return stay({ error: unsure("pasien/voucher", e), ...kept });
  }
  if (refresh) revalidatePath(`/pasien/${patient}`);
  return next({ ok });
}

export async function giveVoucherAction(p: VoucherFormState, f: FormData): Promise<VoucherFormState> {
  const amount = rupiahOf(str(f, "amount"));
  const min = str(f, "min_spend") ? rupiahOf(str(f, "min_spend")) : null;
  const reason = str(f, "reason");
  const friend = reason.startsWith("ajak_teman:") ? reason.slice(11) : "";
  return run(p, f, Number.isSafeInteger(amount) && amount >= 1 && (min === null || (Number.isSafeInteger(min) && min >= 0)), async (db, key, patient) => {
    const v = await giveVoucher(db, key, patient, { amount, minSpend: min, validTo: str(f, "valid_to"), note: str(f, "note"), reason: (friend ? "ajak_teman" : reason) as VoucherReason,
      referralId: friend || undefined, branchIds: f.getAll("branch").filter((x): x is string => typeof x === "string" && UUID.test(x)) });
    return `Voucher ${v.code} diberikan. Kasir melihatnya sendiri saat pasien ini membayar.`;
  }, { invalid: "Tulis nominal dan tagihan minimum dalam rupiah utuh, misalnya 100.000.", referral_thanked: VOUCHER_THANKED, voucher: "Periksa lagi nominal, tagihan minimum, dan keterangannya." });
}
// Beri Voucher in one press for a friend brought (VF-5, 0528). The page is not refreshed: the row of the task would go, and the text to copy with it.
export type ThankState = { error?: string; n?: number; given?: { code: string; text: string | null; print: string } };
export async function thankFriendAction(p: ThankState, f: FormData): Promise<ThankState> {
  const referral = str(f, "referral");
  let given: ThankState["given"];
  const rc = await requestContext();
  const clinic = rc.kind === "ok" ? rc.active.clinic.name : "";
  const s = await run({ n: p.n }, f, UUID.test(referral), async (db, key) => {
    const v = await thankReferral(db, key, referral);
    const all = await patientVouchers(db, v.patient_id);
    const mine = all?.vouchers.find((x) => x.id === v.voucher_id);
    given = { code: v.code, text: mine && all?.may_send ? thanksText(clinic, mine) : null, print: `/pasien/${v.patient_id}/voucher/${v.voucher_id}` };
    return "";
  }, { referral_thanked: VOUCHER_THANKED, referral_thanks_off: "Voucher terima kasih sedang dimatikan di Pengaturan. Beri lewat Beri Voucher di halaman pasien.",
    voucher_limit: "Nilai voucher ini di atas batas manajer. Minta Owner menekan Beri Voucher." }, false);
  return s.error ? { error: s.error, n: s.n } : { given, n: s.n };
}
export async function withdrawVoucherAction(p: VoucherFormState, f: FormData): Promise<VoucherFormState> {
  const id = str(f, "voucher");
  return run(p, f, UUID.test(id), async (db) => { // no key needed: taking back what is taken back already changes nothing (voucher_withdraw)
    await withdrawVoucher(db, id);
    return "Voucher ditarik.";
  }, {});
}
export async function patientReferralAction(p: VoucherFormState, f: FormData): Promise<VoucherFormState> {
  const inviter = str(f, "inviter");
  return run(p, f, !inviter || UUID.test(inviter), async (db, key, patient) => {
    await recordReferral(db, key, { patientId: patient }, { inviterId: inviter || null, mayKnow: f.get("inviter_may_know") === "on" });
    return inviter ? "Pengajak disimpan." : "Pengajak dihapus.";
  }, REFERRAL_REFUSAL);
}
export async function patientSourceAction(p: VoucherFormState, f: FormData): Promise<VoucherFormState> {
  const source = str(f, "source");
  return run(p, f, !source || isPatientSource(source), async (db, key, patient) => {
    await recordSource(db, key, { patientId: patient, source: source && isPatientSource(source) ? source : null });
    return source ? "Sumber pasien disimpan." : "Sumber pasien dihapus.";
  }, { ERR_FORBIDDEN: "Sumber pasien dicatat oleh front office atau CS pusat." });
}
