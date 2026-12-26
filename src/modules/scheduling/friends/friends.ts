// Datang Bersama (FF-9, 0560): another patient at the same time as a saved appointment. Each keeps an own appointment, number, record and bill; the tie
// (appointment_links, kind friends) is for the desk: badge, arrival of all, moving all. Every call runs inside withTenantContext.
import type pg from "pg";
import { CommandError, runCommand } from "../../../lib/command";
import { refusals } from "../../refusals";
import { bindResidencyContext } from "../../platform/residency";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { openings } from "../booking/booking";
import { type Same, sameTime } from "./same";

export class FriendsError extends CommandError {}
const { call } = refusals(FriendsError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));
export const MOST_FRIENDS = 4;

export type Member = { versionId: string; staffId: string | null }; // staffId: who the patient has now
// The starts of a day at which all of them can be served; `moving`: their appointments, whose own places are free.
export async function friendTimes(db: pg.ClientBase, i: { branchId: string; date: string; members: Member[]; moving: string[] }): Promise<{ times: Same[]; staff: Record<string, string> }> {
  const known = new Map<string, Awaited<ReturnType<typeof openings>>>();
  for (const m of i.members) if (!known.has(m.versionId)) known.set(m.versionId, await openings(db, { branchId: i.branchId, versionId: m.versionId, from: i.date, to: i.date, moving: i.moving.length ? i.moving : undefined }));
  const all = i.members.map((m) => known.get(m.versionId)!);
  return { times: sameTime(all.map((x) => x.starts), i.members.map((m) => m.staffId)), staff: Object.assign({}, ...all.map((x) => x.staff)) as Record<string, string> };
}

export async function addFriend(db: pg.ClientBase, key: string, i: { appointmentId: string; patientId: string; versionId: string; staffId: string | null }) {
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const out = await call(() => runCommand<{ appointment_id: string }>(db, { command: "appointment.add_friend", key, body: { appointment: i.appointmentId, patient: i.patientId, version: i.versionId, staff: i.staffId } }, async (c) =>
    (await c.query(`select appointment_add_friend($1, $2, $3, $4) as r`, [i.appointmentId, i.patientId, i.versionId, i.staffId])).rows[0].r));
  if (!out.ok) throw out.error;
  return { appointmentId: out.result.appointment_id, replayed: out.replayed };
}
