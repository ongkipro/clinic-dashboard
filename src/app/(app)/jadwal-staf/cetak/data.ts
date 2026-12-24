// The printed doctor schedule (GAPS N06): the roster page's own loader, reduced to names and hours. Leave and its reasons stay in this module.
import "server-only";
import type { Branch } from "../../../../modules/org/branches/branches";
import { requestContext } from "../../../../modules/org/context/store";
import { type JadwalData, loadJadwal } from "../data";
import { practiceHours } from "../week-copy";

export type JadwalDokter = Exclude<JadwalData, { kind: "ok" }>
  | { kind: "ok"; clinic: string; printedBy: string; now: Date; branch: Branch; week: string; days: string[]; doctors: { id: string; name: string; hours: string[] }[] };

export async function loadJadwalDokter(q: { cabang?: string; minggu?: string }): Promise<JadwalDokter> {
  const p = await loadJadwal(q);
  if (p.kind !== "ok") return p;
  const rc = await requestContext();
  if (rc.kind !== "ok") return { kind: "forbidden" };
  const doctors = p.staff.filter((s) => s.roles.includes("doctor")).sort((a, b) => a.name.localeCompare(b.name, "id"))
    .map((s) => ({ id: s.id, name: s.name, hours: p.days.map((date) => practiceHours({ staffId: s.id, date, until: s.until, shifts: p.shifts, leave: p.leave, closures: p.closures })) }));
  return { kind: "ok", clinic: rc.active.clinic.name, printedBy: rc.active.staffName, now: new Date(), branch: p.branch, week: p.week, days: p.days, doctors };
}
