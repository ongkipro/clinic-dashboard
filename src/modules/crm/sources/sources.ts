// "Tahu klinik dari mana?" (x-b-growth, 0377): the source of a patient, optional, corrected with history. Nobody wrote it down: the lead says it, then the channel of the
// link of an online first booking. growthCounts: new patients per source and one funnel per campaign with its sales, totals only.
import type pg from "pg";
import { runCommand } from "../../../lib/command";
import { call } from "../../cashier/kasir/kasir";
import { assertProductionGoLive } from "../../vendor/profile/profile";

export type { PatientSource } from "./labels";
export { PATIENT_SOURCES, SOURCE_WRITERS } from "./labels";
import type { PatientSource } from "./labels";

export type SourceOf = { source: PatientSource | null; basis: "recorded" | "lead" | "booking" | null; history: { source: PatientSource; by: string; at: string; until: string | null }[] };
export type GrowthCounts = {
  new_patients: { source: PatientSource | null; patients: number }[]; // source null: nobody knows
  campaigns: { campaign_id: string | null; name: string | null; channel: string | null; lead: number; booked: number; arrived: number; paid: number; sales: number }[]; // campaign_id null: leads without one
};
const ready = async (db: pg.ClientBase) => (await db.query(`select to_regprocedure('public.patient_source_of(uuid)') is not null as t`)).rows[0].t as boolean;

/** undefined: this database has no patient sources yet (an older demo). */
export const sourceOf = (db: pg.ClientBase, patientId: string) =>
  call(async () => ((await ready(db)) ? ((await db.query(`select patient_source_of($1) as r`, [patientId])).rows[0].r as SourceOf) : undefined));
/** source null takes the answer off. */
export async function recordSource(db: pg.ClientBase, key: string, n: { patientId: string; source: PatientSource | null; leadId?: string | null }) {
  await assertProductionGoLive(db);
  const p = { patient_id: n.patientId, source: n.source, lead_id: n.leadId ?? null };
  const out = await call(() => runCommand<string | null>(db, { command: "patient_source_record", key, body: p },
    async (c) => (await c.query(`select patient_source_record($1, $2::jsonb) as r`, [key, JSON.stringify(p)])).rows[0].r as string | null));
  if (!out.ok) throw out.error;
  return { sourceId: out.result, replayed: out.replayed };
}
export const growthCounts = (db: pg.ClientBase, f: { from: string; to: string; branchId: string | null }) =>
  call(async () => ((await ready(db)) ? ((await db.query(`select growth_counts($1, $2, $3) as r`, [f.from, f.to, f.branchId])).rows[0].r as GrowthCounts) : null));
