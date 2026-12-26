// A product leaves only when its own bill line is paid (P03, rulebook 26 and 27; migration 0232). Front office marks "tidak diambil"; only the pharmacist takes the
// item off the queue. A medicine may go out before it is paid for the patient's safety (it is billed after, the rest becomes a debt), or free when a recorded
// complaint or incident needs it. Every call runs inside withTenantContext; the database decides role, branch and state.
import type pg from "pg";
import type { Json } from "../../lib/command";
import { command, read } from "./pharmacy";

export async function declineProduct(db: pg.ClientBase, key: string, dispensingId: string) {
  const out = await command<string>(db, "product_decline", key, { dispensing_id: dispensingId }, `select product_decline($1, $2) as r`, [key, dispensingId]);
  return { declineId: out.result, replayed: out.replayed };
}
export async function withdrawDecline(db: pg.ClientBase, key: string, dispensingId: string) {
  const out = await command<string>(db, "product_decline_withdraw", key, { dispensing_id: dispensingId }, `select product_decline_withdraw($1) as r`, [dispensingId]);
  return { declineId: out.result, replayed: out.replayed };
}
/** The pharmacist: all declined units cancel the item, some of them lower it; tellDoctor sends the prescriber a notification without the medicine's name. */
export async function settleDecline(db: pg.ClientBase, key: string, dispensingId: string, tellDoctor: boolean) {
  const out = await command<string>(db, "product_decline_settle", key, { dispensing_id: dispensingId, tell_doctor: tellDoctor }, `select product_decline_settle($1, $2) as r`, [dispensingId, tellDoctor]);
  return { declineId: out.result, replayed: out.replayed };
}

export type Release = { kind: "safety"; reason: string } | { kind: "complaint"; complaintId?: string; incidentId?: string; reason?: string };
export async function releaseMedicine(db: pg.ClientBase, key: string, dispensingId: string, r: Release) {
  const p: Record<string, Json> = { kind: r.kind };
  if (r.reason) p.reason = r.reason;
  if (r.kind === "complaint" && r.complaintId) p.complaint_id = r.complaintId;
  if (r.kind === "complaint" && r.incidentId) p.incident_id = r.incidentId;
  const out = await command<string>(db, "dispensing_release", key, { dispensing_id: dispensingId, release: p }, `select dispensing_release($1, $2, $3::jsonb) as r`, [key, dispensingId, JSON.stringify(p)]);
  return { releaseId: out.result, replayed: out.replayed };
}
export type ReleaseOptions = {
  billed: boolean;
  complaints: { id: string; at: string; triage: "merah" | "kuning" | "hijau" }[];
  incidents: { id: string; at: string; classification: string }[];
};
/** null: this item cannot be released (not a waiting medicine, or released already). */
export const releaseOptions = (db: pg.ClientBase, dispensingId: string) => read<ReleaseOptions | null>(db, `select dispensing_release_options($1) as r`, [dispensingId]);
