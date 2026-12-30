// Upcoming appointments and open paid package sessions for one patient (wave 39 row 2): shown on Buat Janji and Lead Buat Janji before an
// hour is chosen. Reuses courseSources (0648) and nextAppointments (0545); row security hides branches outside the caller's scope so hidden
// visits keep only their start time. No plans, no price, no clinical content.
import type pg from "pg";
import { nextAppointments } from "../../patients/contact/next";
import { courseSources, type Source } from "../course/course";

export type AheadVisit = {
  id: string;
  startsAt: Date;
  timezone: string | null;
  branch: string | null;
  service: string | null;
  performer: string | null;
  state: string | null;
}; // branch null: at a branch the reader may not see

export async function patientAhead(
  db: pg.ClientBase,
  branchId: string,
  patientId: string,
): Promise<{ visits: AheadVisit[]; packages: Source[] }> {
  const { busy, sources } = await courseSources(db, branchId, patientId);
  const next = await nextAppointments(db, patientId);
  const ids = [...new Set([...next.map((x) => x.id), ...busy.map((x) => x.id)])];
  const shown = new Map<string, { state: string; branch: string; timezone: string }>();
  if (ids.length > 0) {
    const r = await db.query<{ id: string; state: string; branch: string; timezone: string }>(
      `select a.id, a.state, b.name as branch, b.timezone from appointments a join branches b on b.id = a.branch_id where a.id = any($1::uuid[])`,
      [ids],
    );
    for (const row of r.rows) shown.set(row.id, row);
  }
  const seen = new Set(next.map((x) => x.id));
  const now = Date.now();
  const visits: AheadVisit[] = [
    ...next.map((x) => ({
      id: x.id,
      startsAt: x.startsAt,
      timezone: x.timezone,
      branch: x.branch,
      service: x.service,
      performer: x.performer,
      state: shown.get(x.id)?.state ?? null,
    })),
    ...busy
      // a patient who is here already has no coming appointment; one that is visible yet not in `next` lies after its 20 rows
      .filter((b) => !seen.has(b.id) && shown.get(b.id)?.state !== "arrived" && b.from.getTime() > now)
      .map((b) => ({
        id: b.id,
        startsAt: b.from,
        timezone: shown.get(b.id)?.timezone ?? null,
        branch: shown.get(b.id)?.branch ?? null,
        service: null,
        performer: null,
        state: shown.get(b.id)?.state ?? null,
      })),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

  const packages = sources.filter((s) => s.kind === "package");
  return { visits, packages };
}
