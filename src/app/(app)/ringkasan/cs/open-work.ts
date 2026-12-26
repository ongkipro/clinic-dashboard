// The CS home, the work that is open now (UX-36; UX4C-18, RES3B-12):
//   - reservations not confirmed yet, per branch and together: appointments_window needs a branch, so it is read once per branch (a clinic
//     has 1 to 5), with the window and filter of Daftar Reservasi; each branch row opens the list with exactly those rows;
//   - complaints past their target: the database lets CS follow only what this person reported (complaint_readable), so the figure says that
//     and equals Keluhan › Laporan Saya, filtered. The clinic's own overdue count stays with the managers.
// Neither takes the clinic's staff_access lock (0200, DEC-220).
import type pg from "pg";
import { type Branch, listBranches } from "../../../../modules/org/branches/branches";
import { readHome, unconfirmedAt } from "../cabang/today";
import { type Listed, part } from "../part";

export type CsOpenWork = {
  unconfirmed?: { n: number; branches: (Listed & { id: string; name: string })[] };
  reportedOverdue?: Listed; // complaints this person reported, not resolved and past their target
};
const localToday = async (db: pg.ClientBase, b: Branch) =>
  (await db.query<{ d: string }>(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d`, [b.timezone])).rows[0].d;

// `branchId`: the branch tab: that branch alone, and no complaints (they are not per branch).
export async function readCsOpenWork(db: pg.ClientBase, branchId: string | null = null): Promise<CsOpenWork> {
  const out: CsOpenWork = {};
  // One part for all branches: appointments_window refuses by role, never one branch of a role that reads them all.
  const branches = await part(db, async () => {
    const rows: (Listed & { id: string; name: string })[] = [];
    for (const b of (await listBranches(db)).filter((x) => !branchId || x.id === branchId)) rows.push({ id: b.id, name: b.name, ...(await unconfirmedAt(db, b.id, await localToday(db, b))) });
    return rows;
  });
  if (branches) out.unconfirmed = { n: branches.reduce((s, b) => s + b.n, 0), branches };
  if (branchId) return out;
  const overdue = await part(db, () => readHome<number | null>(db, `select own_overdue_complaints() as r`));
  if (typeof overdue === "number") out.reportedOverdue = { n: overdue, href: "/keluhan?lewat=1" };
  return out;
}
