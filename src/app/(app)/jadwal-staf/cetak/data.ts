// The printed schedule (GAPS N06, JDW-14): the roster page's own loader, reduced to names and hours. Leave and its reasons stay in this module.
import "server-only";
import type { Branch } from "../../../../modules/org/branches/branches";
import { requestContext } from "../../../../modules/org/context/store";
import { type JadwalData, loadJadwal } from "../data";
import { rosterRows } from "../labels";
import { practiceHours } from "../week-copy";

/** Whose paper: the doctors' is the one for patients; the others hang in the staff room. */
const PAPERS = ["doctor", "nurse", "therapist", "semua"] as const;
export type Paper = (typeof PAPERS)[number];
type Line = { id: string; name: string; hours: string[]; group?: string };
export type JadwalDokter = Exclude<JadwalData, { kind: "ok" }>
  | { kind: "ok"; paper: Paper; clinic: string; printedBy: string; now: Date; branch: Branch; week: string; days: string[]; all: boolean; idle: string[]; doctors: Line[] };

// People without any hours in the week stay off the paper unless `semua` asks for them; `idle` names them, so nobody misses a week that was not entered yet.
export async function loadJadwalDokter(q: { cabang?: string; minggu?: string; semua?: string; peran?: string }): Promise<JadwalDokter> {
  const p = await loadJadwal(q);
  if (p.kind !== "ok") return p;
  const rc = await requestContext();
  if (rc.kind !== "ok") return { kind: "forbidden" };
  const paper = PAPERS.find((x) => x === q.peran) ?? "doctor";
  const line = (s: (typeof p.staff)[number], group?: string): Line => ({ id: s.id, name: s.name, ...(group ? { group } : {}),
    hours: p.days.map((date) => practiceHours({ staffId: s.id, date, until: s.until, shifts: p.shifts, leave: p.leave, closures: p.closures, ...(paper === "doctor" ? {} : { off: "Tidak bertugas" }) })) });
  const named = [...p.staff].sort((a, b) => a.name.localeCompare(b.name, "id"));
  let head = "";
  const every = paper === "semua" ? rosterRows(named).flatMap((r) => { if ("staff" in r) return [line(r.staff, head)]; head = r.head; return []; }) : named.filter((s) => s.roles.includes(paper)).map((s) => line(s));
  const off = (d: { hours: string[] }) => d.hours.every((h) => !/\d/.test(h));
  const all = q.semua === "1" || every.every(off);
  return { kind: "ok", paper, all, idle: every.filter(off).map((d) => d.name), clinic: rc.active.clinic.name, printedBy: rc.active.staffName, now: new Date(), branch: p.branch, week: p.week, days: p.days, doctors: all ? every : every.filter((d) => !off(d)) };
}
