// Hari Ini data (UX-6, PR-7, T-047): one request in the active context. FO/cashier, manager, Owner and
// Admin Pusat read a branch's board (the database decides: visits_today); the same four check patients
// in and close visits. Owner and Admin Pusat may pick any branch, the others their own. The queue number of
// each visit (DEC-058: every check-in gets one) comes from the Antrean reader, which admits the same four roles.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { lateArrivals } from "../../../modules/cashier/deposits/holds";
import { kasirQueue } from "../../../modules/cashier/kasir/kasir";
import { type Branch, listBranches } from "../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { listOf, queueBoard, type Ticket } from "../../../modules/visits/queue/queue";
import { waitingForChoice } from "../../../modules/pharmacy/choices";
import { type ArrivalFacts, arrivalFactsOrNull, closingOpen, type SameDayFacts, sameDay, type Today, today } from "../../../modules/visits/visits";
import { READERS as KASIR_READERS } from "../kasir/labels";
import { READERS as PACKAGE_READERS } from "../kasir/paket-saldo/data";
import { packageSale } from "../kasir/visit-next";

export const BOARD = ["owner", "admin_pusat", "manager", "fo_cashier"];

export type HariIniData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "no-branch" }
  | { kind: "ok"; ctx: RenderedContext; branches: Branch[]; branch: Branch; board: Today; numbers: Record<string, { number: string; list: string }>; facts: ArrivalFacts | null; same: SameDayFacts; late: Record<string, Date>; sales: Record<string, string>; undone: string[]; choosing: string[]; openPack: boolean };

export async function loadHariIni(q: { cabang?: string }): Promise<HariIniData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked" || !BOARD.includes(rc.active.context.actingRole)) return { kind: "forbidden" };
  const c = rc.active.context;
  const wide = ["owner", "admin_pusat"].includes(c.actingRole);
  const allowed = rc.active.branches.map((b) => b.id);
  return withTenantContext(await appPool(), c, async (db) => {
    const all = await listBranches(db);
    const branches = wide ? all : all.filter((b) => allowed.includes(b.id));
    const branch = branches.find((b) => b.id === q.cabang) ?? branches.find((b) => b.id === c.activeBranchId) ?? branches[0];
    if (!branch) return { kind: "no-branch" as const };
    const board = await today(db, branch.id);
    // The numbers under a SAVEPOINT: queue_board refuses a manager or FO looking at a branch other than its active one; the board then
    // shows without numbers (never without the board). A failure that is not a refusal is logged by reader name only.
    let tickets: Ticket[] = [];
    await db.query("savepoint hari_ini_queue");
    try {
      tickets = (await queueBoard(db, branch.id)).tickets;
      await db.query("release savepoint hari_ini_queue");
    } catch (e) {
      await db.query("rollback to savepoint hari_ini_queue");
      if (!(e instanceof CommandError)) console.error("hari-ini: queue reader failed", { error: e instanceof Error ? e.name : "unknown" });
    }
    const facts = await arrivalFactsOrNull(db, branch.id);
    const same = await sameDay(db, branch.id); // the appointments of patients who are here already, and what was joined (0368)
    // with the list of Antrean each number stands in, for the link of Panggil
    const numbers = Object.fromEntries(tickets.map((t) => [t.visitId, { number: t.number, list: listOf(t, facts?.visits[t.visitId]?.servedAt) }]));
    // Chosen with the BC and not sold yet: the visit's link to Jual Paket. Optional as the numbers above.
    let sales: Record<string, string> = {};
    if (KASIR_READERS.has(c.actingRole)) {
      await db.query("savepoint hari_ini_sales");
      try {
        sales = Object.fromEntries(((await kasirQueue(db, branch.id)).packages ?? []).filter((x) => x.patient).map((x) => [x.visit_id, packageSale(x)]));
        await db.query("release savepoint hari_ini_sales");
      } catch (e) {
        await db.query("rollback to savepoint hari_ini_sales");
        if (!(e instanceof CommandError)) console.error("hari-ini: package reader failed", { error: e instanceof Error ? e.name : "unknown" });
      }
    }
    // Paid here and not done yet: the row waits for the treatment and does not offer Tutup Kunjungan as its next step.
    // lazy: one read per visit that is paid and not treated; one reader for the branch if a day has many.
    const undone: string[] = [];
    await db.query("savepoint hari_ini_undone");
    try {
      for (const v of board.visits)
        if (!v.closedAt && v.payment === "done" && v.treatment === "not_started" && (await closingOpen(db, v.id)).undone.length > 0) undone.push(v.id);
      await db.query("release savepoint hari_ini_undone");
    } catch (e) {
      await db.query("rollback to savepoint hari_ini_undone");
      if (!(e instanceof CommandError)) console.error("hari-ini: undone reader failed", { error: e instanceof Error ? e.name : "unknown" });
    }
    // The doctor is done and the BC still has the plan to talk over (Pasienku ▸ Siap Diskusi Pilihan): closing is not the next step. Read as the front
    // desk; the others' board stays as it was.
    let choosing: string[] = [];
    if (c.actingRole === "fo_cashier") {
      await db.query("savepoint hari_ini_choosing");
      try {
        choosing = (await waitingForChoice(db, branch.id, board.visits.map((v) => ({ id: v.id, closed: v.closedAt !== null, doctor: v.doctor })), async () => true)).map((v) => v.id);
        await db.query("release savepoint hari_ini_choosing");
      } catch (e) {
        await db.query("rollback to savepoint hari_ini_choosing");
        if (!(e instanceof CommandError)) console.error("hari-ini: choice reader failed", { error: e instanceof Error ? e.name : "unknown" });
      }
    }
    const late = await lateArrivals(db, board.arrivals.map((a) => a.id));
    return { kind: "ok" as const, ctx: renderedContext(c), branches, branch, board, numbers, facts, same, late, sales, undone, choosing, openPack: PACKAGE_READERS.has(c.actingRole) };
  });
}
