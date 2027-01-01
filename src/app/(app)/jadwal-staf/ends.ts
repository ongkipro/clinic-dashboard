// JDW-15: the roster runs out and nobody can book after it. Pure; shown on Jadwal Praktik and on the manager's home. Counted per role, so a branch whose
// nurses are forgotten hears that too. Only a role that had hours in the last 14 days counts: a branch that never planned has its own sentence elsewhere.
import type { RosterEnd } from "../../../modules/scheduling/rosters/rosters";
import { dayLabel, firstRole, ROLE_LABEL } from "./labels";
import { addDays, mondayOf } from "./week-copy";

const BOOKED = ["doctor", "nurse", "therapist"]; // the roles a patient books
const AHEAD = 14;
const day = (d: string) => dayLabel(d).replace(",", "");

/** What to say, and the first empty week (its Monday); null while every role is planned past the coming 14 days. `closesOn`, the last day a branch is
 *  open: nothing is said when that is within those days, nor of a role whose next empty week begins after it. */
export function endsText(staff: readonly { id: string; roles: readonly string[] }[], ends: readonly RosterEnd[], today: string, closesOn: string | null = null): { text: string; week: string } | null {
  if (closesOn && closesOn < addDays(today, AHEAD)) return null;
  const role = new Map(staff.map((s) => [s.id, firstRole(s.roles)]));
  const by = new Map<string, { last: string; recent: boolean }>();
  for (const e of ends) {
    const r = role.get(e.staffId);
    if (!r) continue;
    const x = by.get(r);
    by.set(r, { last: x && x.last > e.last ? x.last : e.last, recent: Boolean(x?.recent) || e.recent });
  }
  const known = Object.keys(ROLE_LABEL).flatMap((r) => { const x = by.get(r); return x?.recent ? [{ r, last: x.last }] : []; });
  const short = known.filter((x) => x.last < addDays(today, AHEAD) && !(closesOn && addDays(mondayOf(x.last), 7) > closesOn));
  if (short.length === 0) return null;
  const booked = known.filter((x) => BOOKED.includes(x.r));
  const all = booked.length > 0 && booked.every((x) => short.includes(x));
  const last = all ? booked.map((x) => x.last).sort().at(-1)! : "";
  // "baru terisi" is for a role that ends before the patients' roles do
  const early = short.filter((x) => !last || x.last < last);
  const text = [
    all && `Jadwal Praktik terisi sampai ${day(last)}. Setelah itu pasien belum bisa booking.`,
    early.length > 0 && `${early.map((x, i) => `${i === 0 ? ROLE_LABEL[x.r] : ROLE_LABEL[x.r].replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())} ${i === 0 ? "baru terisi " : ""}sampai ${day(x.last)}`).join(", ")}.`,
  ].filter(Boolean).join(" ");
  const first = addDays(mondayOf(short.map((x) => x.last).sort()[0]), 7);
  const now = mondayOf(today);
  return { text, week: first > now ? first : now };
}
