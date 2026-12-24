"use server";
// Beri Voucher, Tarik Voucher (q-market-5) and Diajak oleh (q-market-7) on the patient. The database holds the limits, the patient and the referral; an unknown
// outcome keeps the key, so a second press replays.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type pg from "pg";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { unsure } from "../../../../lib/unsure";
import { recordReferral, REFERRAL_REFUSAL } from "../../../../modules/crm/referrals/referrals";
import { isPatientSource } from "../../../../modules/crm/sources/labels";
import { recordSource } from "../../../../modules/crm/sources/sources";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { giveVoucher, type VoucherReason, withdrawVoucher } from "../../../../modules/promo/vouchers";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { known } from "../../kasir/retry";

export type VoucherFormState = { error?: string; ok?: string; n?: number; values?: Record<string, string>; branches?: string[] };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk ini. Minta manajer cabang.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka atau sedang ditangguhkan. Hubungi Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Formulir ini sudah dikirim dengan isi lain. Muat ulang halaman, lalu periksa hasilnya.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  voucher_limit: "Di atas batas manajer. Minta Owner yang memberi voucher ini.",
  voucher_date: "Pilih tanggal berlaku dari hari ini sampai paling lama satu tahun.",
  voucher_reason: "Pilih alasannya. Untuk Lainnya, tulis keterangan minimal 3 huruf.",
  voucher_used: "Voucher ini sudah dipakai, jadi tidak bisa ditarik.",
  voucher_of_owner: "Voucher ini diberikan Owner. Hanya Owner yang bisa menariknya.",
  referral_not_ready: "Teman yang diajak belum datang dan membayar, atau belum setuju pengajaknya diberi tahu.",
};
const VOUCHER_THANKED = "Ucapan terima kasih untuk ajakan ini sudah diberikan.";
const digits = (v: string) => Number(v.replace(/[^\d]/g, "") || NaN);

async function run(p: VoucherFormState, f: FormData, work: (db: pg.ClientBase, key: string, patient: string) => Promise<string>, copy: Record<string, string>): Promise<VoucherFormState> {
  const values = Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$") && k !== "key")) as Record<string, string>;
  const kept = { values, branches: f.getAll("branch").filter((x): x is string => typeof x === "string") };
  const next = (s: VoucherFormState): VoucherFormState => ({ ...s, n: (p.n ?? 0) + 1 });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return next({ error: COPY.ERR_FORBIDDEN, ...kept });
  if (staleContext(f, rc.active.context)) return next({ error: STALE_CONTEXT, ...kept });
  const key = str(f, "key");
  const patient = str(f, "patient");
  if (!UUID.test(key) || !UUID.test(patient)) return next({ error: COPY.ERR_INVALID_INPUT, ...kept });
  let ok: string;
  try {
    ok = await withTenantContext(await appPool(), rc.active.context, (db) => work(db, key, patient));
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return next({ error: "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.", ...kept });
    if (e instanceof CommandError) {
      const s = { error: copy[(e as { reason?: string }).reason ?? ""] ?? COPY[(e as { reason?: string }).reason ?? ""] ?? copy[e.code] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, ...kept };
      return known(e) ? next(s) : { ...s, n: p.n ?? 0 };
    }
    return { error: unsure("pasien/voucher", e), ...kept, n: p.n ?? 0 };
  }
  revalidatePath(`/pasien/${patient}`);
  return next({ ok });
}

export async function giveVoucherAction(p: VoucherFormState, f: FormData): Promise<VoucherFormState> {
  const amount = digits(str(f, "amount"));
  const min = str(f, "min_spend") ? digits(str(f, "min_spend")) : null;
  const reason = str(f, "reason");
  const friend = reason.startsWith("ajak_teman:") ? reason.slice(11) : "";
  return run(p, f, async (db, key, patient) => {
    if (!Number.isSafeInteger(amount) || amount < 1 || (min !== null && !Number.isSafeInteger(min))) throw new CommandError("ERR_INVALID_INPUT");
    const v = await giveVoucher(db, key, patient, { amount, minSpend: min, validTo: str(f, "valid_to"), note: str(f, "note"), reason: (friend ? "ajak_teman" : reason) as VoucherReason,
      referralId: friend || undefined, branchIds: f.getAll("branch").filter((x): x is string => typeof x === "string" && UUID.test(x)) });
    return `Voucher ${v.code} diberikan. Kasir melihatnya sendiri saat pasien ini membayar.`;
  }, { referral_thanked: VOUCHER_THANKED, voucher: "Periksa lagi nominal, tagihan minimum, dan keterangannya." });
}
export async function withdrawVoucherAction(p: VoucherFormState, f: FormData): Promise<VoucherFormState> {
  const id = str(f, "voucher");
  return run(p, f, async (db) => {
    if (!UUID.test(id)) throw new CommandError("ERR_INVALID_INPUT");
    await withdrawVoucher(db, id);
    return "Voucher ditarik.";
  }, {});
}
export async function patientReferralAction(p: VoucherFormState, f: FormData): Promise<VoucherFormState> {
  const inviter = str(f, "inviter");
  return run(p, f, async (db, key, patient) => {
    if (inviter && !UUID.test(inviter)) throw new CommandError("ERR_INVALID_INPUT");
    await recordReferral(db, key, { patientId: patient }, { inviterId: inviter || null, mayKnow: f.get("inviter_may_know") === "on" });
    return inviter ? "Pengajak disimpan." : "Pengajak dihapus.";
  }, REFERRAL_REFUSAL);
}
export async function patientSourceAction(p: VoucherFormState, f: FormData): Promise<VoucherFormState> {
  const source = str(f, "source");
  return run(p, f, async (db, key, patient) => {
    if (source && !isPatientSource(source)) throw new CommandError("ERR_INVALID_INPUT");
    await recordSource(db, key, { patientId: patient, source: source && isPatientSource(source) ? source : null });
    return source ? "Sumber pasien disimpan." : "Sumber pasien dihapus.";
  }, { ERR_FORBIDDEN: "Sumber pasien dicatat oleh front office atau CS pusat." });
}
