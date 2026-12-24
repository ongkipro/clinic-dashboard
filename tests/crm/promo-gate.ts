// P27 (0243): every promo needs the approved legal evidence (Q-15) and leaves only between 07.00 and 21.00. Shared by the suites that queue one.
import type pg from "pg";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance";

const wibDay = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
/** 12.00 WIB, `days` from today, whatever hour the test itself runs at. */
export const noonWib = (days: number) => new Date(`${wibDay(days)}T05:00:00Z`);
/** The owner uploads and approves synthetic counsel evidence, so the gate of this clinic is open. */
export async function openPromoGate(admin: pg.ClientBase, tenantId: string, asOwner: (fn: (db: pg.PoolClient) => Promise<unknown>) => Promise<unknown>) {
  await asOwner((db) => uploadEvidence(db, { obligationKey: "public_site_counsel", fileName: "pendapat.pdf", content: Buffer.from(`%PDF-1.7\ngate ${tenantId}\n%%EOF\n`),
    expertName: "Konsultan Hukum Sintetis", documentDate: "2026-10-01" }));
  const item = (await admin.query(`select id from evidence_items where tenant_id = $1 and obligation_key = 'public_site_counsel'`, [tenantId])).rows[0].id as string;
  const file = (await admin.query(`select id from evidence_files where item_id = $1 order by version desc limit 1`, [item])).rows[0].id as string;
  await asOwner((db) => decideEvidence(db, item, file, "approved", undefined, wibDay(300)));
}
/** The inbox reads the wall clock: this test database answers "inside the hours" always, so a suite does not depend on the time it runs. */
export const anyHour = (admin: pg.ClientBase) => admin.query(`create or replace function public.promo_hours(p_tenant uuid, p_branch uuid, p_at timestamptz) returns boolean
  language sql stable set search_path = pg_catalog, pg_temp as $$ select true $$`);
