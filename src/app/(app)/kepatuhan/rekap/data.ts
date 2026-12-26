// What the address of Rekap untuk Dinas asks for: one part (kegiatan of a month, limbah of a half year) of one branch. The page, the printed sheet and the CSV file.
import "server-only";
import type { Db } from "../../../../db/rls/context";
import { activityRecap, wasteRecap } from "../../../../modules/safety/recap";
import { type BranchOk, readBranch } from "../branch-reader";
import { halfOf, halfStart, monthOf } from "../periods";
import { READERS } from "./labels";

export type Ask = { bagian?: string; bulan?: string; semester?: string; cabang?: string };
const one = (v: unknown) => (typeof v === "string" ? v : undefined);
export const ask = (q: Record<string, unknown>): Ask => ({ bagian: one(q.bagian), bulan: one(q.bulan), semester: one(q.semester), cabang: one(q.cabang) });
async function part(db: Db, b: BranchOk, q: Ask) {
  if (q.bagian === "limbah") {
    const half = halfOf(q.semester, b.today);
    return { part: "limbah" as const, half, w: await wasteRecap(db, b.branch.id, halfStart(half)) };
  }
  const month = monthOf(q.bulan, b.today);
  return { part: "kegiatan" as const, month, a: await activityRecap(db, b.branch.id, `${month}-01`) };
}
export const loadRecap = (q: Ask, also?: (db: Db, b: BranchOk) => Promise<void>) => readBranch(READERS, q.cabang, async (db, b) => { const d = await part(db, b, q); await also?.(db, b); return d; });
