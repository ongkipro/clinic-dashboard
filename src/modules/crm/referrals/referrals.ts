// Diajak oleh (q-market-7, 0342): which patient brought a new one, written on the patient or on a lead with the source Rujukan. One level: no chain, no money, no
// commission, no code to spread, and nothing is promised beforehand (Permenkes 1787/2010 Pasal 5 huruf m).
import type pg from "pg";
import { runCommand } from "../../../lib/command";
import { call } from "../../cashier/kasir/kasir";
import { assertProductionGoLive } from "../../vendor/profile/profile";

export type Referral = { id: string; inviter_id: string; name: string; mrn: string; may_know: boolean; recorded_at: string };
export type ReferralOf = { patientId: string } | { leadId: string };
const ready = async (db: pg.ClientBase) => (await db.query(`select to_regprocedure('public.referral_of(uuid,uuid)') is not null as t`)).rows[0].t as boolean;

/** undefined: this database has no referrals yet (an older demo); null: nobody written down. */
export const referralOf = (db: pg.ClientBase, of: ReferralOf) =>
  call(async () => ((await ready(db))
    ? ((await db.query(`select referral_of($1, $2) as r`, ["patientId" in of ? of.patientId : null, "leadId" in of ? of.leadId : null])).rows[0].r as Referral | null) : undefined));
/** inviterId null takes the name off. Returns the referral, or null when none is left. */
export async function recordReferral(db: pg.ClientBase, key: string, of: ReferralOf, n: { inviterId: string | null; mayKnow: boolean }) {
  await assertProductionGoLive(db);
  const p = { ...("patientId" in of ? { patient_id: of.patientId } : { lead_id: of.leadId }), inviter_id: n.inviterId, may_know: n.mayKnow };
  const out = await call(() => runCommand<string | null>(db, { command: "referral_record", key, body: p },
    async (c) => (await c.query(`select referral_record($1, $2::jsonb) as r`, [key, JSON.stringify(p)])).rows[0].r as string | null));
  if (!out.ok) throw out.error;
  return { referralId: out.result, replayed: out.replayed };
}
export type ReferralCounts = { brought: number; paid: number };
export const referralCounts = (db: pg.ClientBase, f: { from: string; to: string; branchId: string | null }) =>
  call(async () => ((await ready(db)) ? ((await db.query(`select referral_counts($1, $2, $3) as r`, [f.from, f.to, f.branchId])).rows[0].r as ReferralCounts) : null));

export const REFERRAL_WRITERS: readonly string[] = ["owner", "manager", "fo_cashier", "central_cs"];
export const REFERRAL_REFUSAL: Record<string, string> = {
  referral_self: "Pasien tidak bisa menjadi pengajaknya sendiri.",
  referral_not_new: "Pasien ini sudah pernah datang dan membayar, jadi pengajaknya tidak bisa dipilih lagi.",
  referral_thanked: "Pengajaknya sudah diberi voucher, jadi catatan ini tidak diubah lagi.",
  referral_source: "Pengajak hanya untuk lead dengan sumber Rujukan.",
  "inviter not found": "Pasien pengajak tidak ditemukan. Cari ulang.",
};
