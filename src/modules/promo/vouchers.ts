// Voucher pasien (q-market-5, 0342): a promo code with one use and one patient. It is a price cut when used: no revenue and no liability when given. The database
// holds the limits (SET-12 for a manager), the patient, the family link and the medicines; Kasir offers it by itself through promo_offers.
import type pg from "pg";
import { runCommand } from "../../lib/command";
import { call } from "../cashier/kasir/kasir";
import { assertProductionGoLive } from "../vendor/profile/profile";
import type { VOUCHER_REASONS } from "./schema";
import { promoValue } from "./terms";

export type VoucherReason = (typeof VOUCHER_REASONS)[number];
export type VoucherState = "active" | "used" | "expired" | "withdrawn";
export type Voucher = {
  id: string; code: string; amount: number; cap_pct: number | null; min_spend: number | null; valid_to: string; reason: string; given_by: string; given_at: string;
  branches: string[]; state: VoucherState; can_withdraw: boolean;
};
export type PatientVouchers = {
  can_give: boolean; today: string; limit: { rupiah: number; percent: number } | null; may_send: boolean; branches: { id: string; name: string }[];
  /** The clinic's standard thank-you for bringing a friend (SET-52); null when it is off, absent in an older demo database. */
  standard?: { rupiah: number; hari: number } | null;
  friends: { referral_id: string; name: string; mrn: string }[]; vouchers: Voucher[];
};
/** null: this database has no vouchers yet (an older demo). */
export const patientVouchers = (db: pg.ClientBase, patientId: string) =>
  call(async () => {
    const there = (await db.query(`select to_regprocedure('public.patient_vouchers(uuid)') is not null as t`)).rows[0].t as boolean;
    return there ? ((await db.query(`select patient_vouchers($1) as r`, [patientId])).rows[0].r as PatientVouchers) : null;
  });

export type NewVoucher = { amount: number; reason: VoucherReason; note?: string; validTo: string; branchIds?: string[]; minSpend?: number | null; referralId?: string };
export async function giveVoucher(db: pg.ClientBase, key: string, patientId: string, n: NewVoucher) {
  await assertProductionGoLive(db);
  const p = { amount: n.amount, reason: n.reason, note: n.note?.trim() || null, valid_to: n.validTo, branch_ids: n.branchIds ?? [], min_spend: n.minSpend ?? null, referral_id: n.referralId ?? null };
  const out = await call(() => runCommand<{ voucher_id: string; code: string }>(db, { command: "voucher_give", key, body: { patient_id: patientId, ...p } },
    async (c) => (await c.query(`select voucher_give($1, $2, $3::jsonb) as r`, [key, patientId, JSON.stringify(p)])).rows[0].r as { voucher_id: string; code: string }));
  if (!out.ok) throw out.error;
  return { ...out.result, replayed: out.replayed };
}
/** The thank-you for one friend in one press (0528): the standard value of SET-52, everything else as voucher_give. */
export async function thankReferral(db: pg.ClientBase, key: string, referralId: string) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<{ voucher_id: string; code: string; patient_id: string }>(db, { command: "referral_thank", key, body: { referral_id: referralId } },
    async (c) => (await c.query(`select referral_thank($1, $2) as r`, [key, referralId])).rows[0].r as { voucher_id: string; code: string; patient_id: string }));
  if (!out.ok) throw out.error;
  return { ...out.result, replayed: out.replayed };
}
export const withdrawVoucher = (db: pg.ClientBase, voucherId: string) => call(async () => { await db.query(`select voucher_withdraw($1)`, [voucherId]); });

const day = (d: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
/** The terms in plain lines, the same on the page, on paper and in the text to copy. */
export function voucherTerms(v: Voucher): string[] {
  return [
    `Potongan ${promoValue({ discount_kind: "rupiah", discount_value: v.amount, max_discount: null, cap_pct: v.cap_pct })}`,
    `Berlaku sampai ${day(v.valid_to)}`,
    `Di ${v.branches.length ? v.branches.join(", ") : "semua cabang"}`,
    ...(v.min_spend ? [`Tagihan minimum ${rp(v.min_spend)}`] : []),
    "Sekali pakai, untuk pasien ini atau wali dan anak yang sudah tercatat",
    "Tidak bisa diuangkan, tanpa kembalian, dan tidak digabung dengan promo atau diskon lain pada item yang sama",
    "Tidak berlaku untuk obat",
  ];
}
/** With the thank-you above it for a friend brought; the friend is never named in a message (what is written here can be read by others). */
export const thanksText = (clinic: string, v: Voucher) => `Terima kasih sudah mengajak teman ke ${clinic}. Ini voucher untuk kunjungan Anda berikutnya.\n\n${voucherText(clinic, v)}`;
export const voucherText = (clinic: string, v: Voucher) =>
  [`Voucher ${clinic}`, `Kode: ${v.code}`, ...voucherTerms(v).map((x) => `- ${x}`), "Sebutkan nama Anda di kasir saat membayar."].join("\n");
