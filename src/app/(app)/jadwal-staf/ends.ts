// JDW-15: the roster runs out and nobody can book after it. Pure; shown on Jadwal Praktik and on the manager's home. Counted per role, so a branch whose
// nurses are forgotten hears that too. Only a role that had hours in the last 14 days counts: a branch that never planned has its own sentence elsewhere.
import type { RosterEnd } from "../../../modules/scheduling/rosters/rosters";
import { dayLabel, firstRole, ROLE_LABEL } from "./labels";
import { addDays, mondayOf } from "./week-copy";

const BOOKED = ["doctor", "nurse", "therapist"]; // the roles a patient books
const AHEAD = 14;
const day = (d: string) => dayLabel(d).replace(",", "");

const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

type Shut = { date: string; from: string | null };

/** What to say, and the first empty day with its week (the Monday); null while no role has an empty day among the 14 from today on. `closesOn`, the last day a
 *  branch is open: nothing is said when that is within those days, nor of a day after it. `opens`: the weekdays (0 is Sunday) on which the branch is ever open;
 *  empty while no hours are known: then every day counts. `closures`: the planned ones; a whole day closed is no empty day. */
export function endsText(staff: readonly { id: string; roles: readonly string[] }[], ends: readonly RosterEnd[], today: string, closesOn: string | null = null, opens: readonly number[] = [], closures: readonly Shut[] = []): { text: string; week: string; day: string } | null {
  const horizon = addDays(today, AHEAD); // the first day after the 14
  if (closesOn && closesOn < horizon) return null;
  const shut = new Set(closures.filter((c) => c.from === null).map((c) => c.date));
  const role = new Map(staff.map((s) => [s.id, firstRole(s.roles)]));
  const filled = (roles: readonly string[]) => [...new Set(ends.flatMap((e) => (roles.includes(role.get(e.staffId) ?? "") ? e.dates : [])))].sort();
  // Where the roster of a role ends: its last filled day before at least 7 days without anybody of that role, or before nothing at all. One shift far ahead
  // is then no roster (A28). Days gone by and days the branch is closed are not counted.
  // lazy: a shorter hole is not reported, also not one that staggered weekdays hide (one doctor Mon/Wed/Fri until the 8th, another Tue/Thu until the 14th):
  // the grid shows that per day; compare each weekday on its own if managers miss it.
  const end = (dates: readonly string[]): { last: string; empty: string } | null => {
    for (const [i, last] of dates.entries()) {
      const next = dates[i + 1];
      const free: string[] = [];
      for (let d = last < today ? today : addDays(last, 1); d < (next ?? horizon); d = addDays(d, 1)) if (!shut.has(d)) free.push(d);
      if (next && free.length < 7) continue;
      // A weekday on which the role never worked is no empty day for it, once its filled days cover a whole week (fewer tell nothing about the other weekdays)
      // and while the branch still opens on one of its weekdays.
      const open = (n: number) => opens.length === 0 || opens.includes(n);
      const worked = dates[0] <= addDays(last, -6) ? [...new Set(dates.slice(0, i + 1).map(weekday))].filter(open) : [];
      const empty = free.find((d) => d < horizon && !(closesOn && d > closesOn) && (worked.length > 0 ? worked.includes(weekday(d)) : open(weekday(d))));
      if (empty) return { last, empty };
    }
    return null;
  };
  const known = Object.keys(ROLE_LABEL).flatMap((r) => { const dates = filled([r]); return dates[0] <= today ? [{ r, end: end(dates) }] : []; });
  const short = known.flatMap((x) => (x.end ? [{ r: x.r, ...x.end }] : []));
  if (short.length === 0) return null;
  // "Setelah itu" is for all the patients' roles together: after the last of them nobody is there for a week or more.
  const booked = known.filter((x) => BOOKED.includes(x.r));
  const until = booked.length > 0 && booked.every((x) => x.end) ? booked.map((x) => x.end!.last).sort().at(-1)! : "";
  const again = until && filled(BOOKED).find((d) => d > until);
  const last = again && again <= addDays(until, 7) ? "" : until;
  // "baru terisi" is for a role that ends before the patients' roles do
  const early = short.filter((x) => !last || x.last < last);
  const text = [
    last && `Jadwal Praktik terisi sampai ${day(last)}. Setelah itu pasien ${again ? `baru bisa booking lagi mulai ${day(again)}` : "belum bisa booking"}.`,
    early.length > 0 && `${early.map((x, i) => `${i === 0 ? ROLE_LABEL[x.r] : ROLE_LABEL[x.r].replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())} ${i === 0 ? "baru terisi " : ""}sampai ${day(x.last)}`).join(", ")}.`,
  ].filter(Boolean).join(" ");
  const first = short.map((x) => x.empty).sort()[0];
  return { text, week: mondayOf(first), day: first };
}
