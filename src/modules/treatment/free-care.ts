// Linked care without a bill (P06, 0259; rulebook 23 group A): the doctor or the nurse marks a planned treatment as care for a problem the clinic owes, linked to
// a clinical complaint or an incident of the same patient. No approval and no bill; it starts at once, earns no commission and never uses a package session.
import type pg from "pg";
import type { Json } from "../../lib/command";
import { call, command } from "./treatment";

export type FreeCause = { complaintId: string } | { incidentId: string };
export async function markFreeCare(db: pg.ClientBase, key: string, visitId: string, planItemId: string, cause: FreeCause) {
  const p: Record<string, Json> = { plan_item_id: planItemId, ...("complaintId" in cause ? { complaint_id: cause.complaintId } : { incident_id: cause.incidentId }) };
  const out = await command<string>(db, "free_care_mark", key, { visit_id: visitId, care: p }, `select free_care_mark($1, $2, $3::jsonb) as r`, [key, visitId, JSON.stringify(p)]);
  return { id: out.result, replayed: out.replayed };
}
export async function withdrawFreeCare(db: pg.ClientBase, key: string, visitId: string, planItemId: string) {
  const out = await command<string>(db, "free_care_withdraw", key, { visit_id: visitId, plan_item_id: planItemId }, `select free_care_withdraw($1, $2) as r`, [visitId, planItemId]);
  return { id: out.result, replayed: out.replayed };
}

// Dates and state only: what the complaint says is read on its own page.
export type FreeCare = {
  can_mark: boolean;
  items: { plan_item_id: string; marked_at: string; marked_by: string; cause: "complaint" | "incident" }[];
  complaints: { id: string; at: string; open: boolean }[];
  incidents: { id: string; at: string }[];
};
export const freeCare = (db: pg.ClientBase, visitId: string) => call(async () => (await db.query(`select free_care_get($1) as r`, [visitId])).rows[0].r as FreeCare);
