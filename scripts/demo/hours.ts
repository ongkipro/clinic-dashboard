// Datang and Pulang of the demo clinics (PF-1): a code screen per branch and the hours of every shift since the first day of last month, recorded by each person
// with the code of that minute. Now and then somebody is late, somebody stays away, somebody forgets Pulang: the manager corrects the older ones the next
// morning, the last ones still wait. Its own random series, so the visits of the clinic stay the same.
import { correctAttendance, markAttendance, pairScreen, screenFeed } from "../../src/modules/attendance/attendance.ts";
import { office, OFFICE_HOURS, weekday } from "./every-office.ts";
import { addItem, setRate } from "../../src/modules/pay/pay.ts";
import { type Actor, key, series, type timeline, wib, type World } from "./life.ts";

const MIN = 60_000;
export const SCREENS = ["Tablet front office", "Layar pintu staf"] as const;

export function planHours(w: World, t: ReturnType<typeof timeline>) {
  const r = series(4801);
  const token = new Map<string, string>();
  const out = { marks: 0, corrected: 0 };
  const until = w.realNow() - 5 * MIN;
  const lastMonth = new Date(`${w.day(0).slice(0, 7)}-01T00:00:00Z`);
  lastMonth.setUTCMonth(lastMonth.getUTCMonth() - (w.days > 84 ? 2 : 1)); // a longer life has a month whose pay is already paid
  const first = Math.max(-w.days, Math.round((lastMonth.getTime() - Date.parse(`${w.day(0)}T00:00:00Z`)) / 86_400_000));
  for (const [i, branch] of [w.b1, w.b2].entries())
    t.plan(wib(w.day(first), "07:05"), async () => {
      token.set(branch, (await w.as(w.staff.MGR, (db) => pairScreen(db, key(), branch, SCREENS[i]), { branchId: branch })).token!);
    });
  const mark = async (who: Actor, branch: string, kind: "in" | "out") => {
    const code = (await screenFeed(w.pool, token.get(branch)!))!.code;
    const m = await w.as(who, (db) => markAttendance(db, key(), kind, code), { branchId: branch });
    if (!m.ok) throw new Error(`demo seed: the code of the screen was refused (${m.reason})`);
    out.marks++;
    return m.id;
  };
  const away = async (who: Actor, day: string) =>
    (await w.owner.query(`select 1 from staff_leave where staff_id = $1 and cancelled_at is null and $2 between from_date and to_date`, [who.staffId, day])).rowCount! > 0;

  let open = 0; // forgotten Pulang without an answer yet
  for (let d = first; d <= 0; d++) {
    const day = w.day(d);
    for (const [i, branch] of [w.b1, w.b2].entries()) {
      const team = (n: number) => { const x = w.teams[n]; return [x.doc, x.nurse, x.therapist, x.bc]; };
      const shifts: [Actor, string, string][] = [
        ...team(i).map((x): [Actor, string, string] => [x, "08:00", "14:30"]), ...team(1 - i).map((x): [Actor, string, string] => [x, "15:00", "20:30"]), [w.fo[branch], "08:00", "20:30"],
        ...(i === 0 && weekday(day) ? office(w).map((x): [Actor, string, string] => [x, ...OFFICE_HOURS]) : []),
      ];
      for (const [who, starts, ends] of shifts) {
        const lateBy = r.chance(0.07) ? r.int(12, 38) : -r.int(1, 13);
        const stay = r.int(1, 14);
        const never = r.chance(0.012);
        const forgets = !never && starts !== OFFICE_HOURS[0] && who !== w.fo[branch] && r.chance(0.018);
        const came = wib(day, starts) + lateBy * MIN + r.int(0, 50) * 1000;
        const left = wib(day, ends) + stay * MIN + r.int(0, 50) * 1000;
        if (never || came > until) continue;
        t.plan(came, async () => {
          if (await away(who, day)) return;
          const id = await mark(who, branch, "in");
          if (!forgets) {
            if (left <= until) t.plan(left, async () => void (await mark(who, branch, "out")));
            return;
          }
          const nextDay = wib(w.day(d + 1), "09:10") + r.int(0, 40) * MIN;
          if (d < -4 && nextDay <= until)
            t.plan(nextDay, async () => {
              const at = new Date(came + 7 * 3_600_000).toISOString().slice(11, 16);
              await w.as(w.staff.MGR, (db) => correctAttendance(db, key(), { id, branchId: branch, staffId: who.staffId, date: day, came: at, left: ends, reason: "Lupa menekan Pulang, pulang sesuai jadwal" }), { branchId: branch });
              out.corrected++;
            });
          else open++;
        });
      }
    }
  }
  // Rekap Bayaran (PF-2): uang duduk of the two teams, and what finance typed for last month. The sheet stays a draft: the commission of the month still waits for the owner.
  t.plan(wib(w.day(first), "07:30"), async () => {
    const [docs, others] = [w.teams.map((x) => x.doc), w.teams.flatMap((x) => [x.nurse, x.therapist])];
    await w.as(w.staff.FIN, (db) => setRate(db, key(), { staffIds: docs.map((x) => x.staffId), amount: 200_000, basis: "higher", from: w.day(first) }));
    await w.as(w.staff.FIN, (db) => setRate(db, key(), { staffIds: others.map((x) => x.staffId), amount: 50_000, basis: "plus", from: w.day(first) }));
  });
  const monthEnd = Math.round((Date.parse(`${w.day(0).slice(0, 7)}-01T00:00:00Z`) - Date.parse(`${w.day(0)}T00:00:00Z`)) / 86_400_000) - 1;
  if (monthEnd > first && wib(w.day(monthEnd), "16:40") <= until)
    t.plan(wib(w.day(monthEnd), "16:40"), async () => {
      const period = w.day(monthEnd).slice(0, 7);
      const line = (who: Actor, branchId: string, kind: "bonus" | "addition" | "deduction", amount: number, reason: string) =>
        w.as(w.staff.FIN, (db) => addItem(db, key(), { period, staffId: who.staffId, branchId, kind, amount, reason }));
      await line(w.teams[0].bc, w.b1, "bonus", 500_000, "Target penjualan bulan ini tercapai");
      await line(w.teams[1].nurse, w.b2, "addition", 150_000, "Ganti ongkos ke cabang Kemang dua kali");
      await line(w.fo[w.b1], w.b1, "deduction", 75_000, "Seragam kedua, sesuai kesepakatan");
    });
  return { out, open: () => open };
}
