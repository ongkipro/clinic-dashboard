// Pendampingan data (UX-7, 19:86, PR-9; T-051): the BC's queue at the active branch and one visit's flow
// page. The BC role only (07:44, nav "BC"); the database decides (pendampingan_visits / pendampingan_visit).
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { planOptions, type Plan } from "../../../modules/clinical/exam/exam";
import { type Caution, patientCautions, type Queue, queue, type VisitIntake, visitIntake } from "../../../modules/clinical/intake/intake";
import { getBranch } from "../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { CommandError } from "../../../lib/command";
import { type GuidingPlan, guidingBcPlans } from "../../../modules/commission/commission";

export type QueueData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "no-branch" }
  | { kind: "ok"; ctx: RenderedContext; queue: Queue; staffId: string; tz: string };

export async function loadQueue(): Promise<QueueData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || c.actingRole !== "bc") return { kind: "forbidden" };
  if (!c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => ({
    kind: "ok" as const, ctx: renderedContext(c), queue: await queue(db, c.activeBranchId!), staffId: c.staffId,
    // the branch's own clock for the arrival times (WIB / WITA / WIT)
    tz: (await getBranch(db, c.activeBranchId!))?.timezone ?? "Asia/Jakarta",
  }));
}

export type VisitData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "not-found" }
  | { kind: "ok"; ctx: RenderedContext; page: VisitIntake; staffId: string; isBc: boolean; tz: string; plans: Plan[] | null; cautions: Caution[]; guiding: GuidingPlan[] | null };

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
// Diskusi Pilihan (C-01): the patient's active plans with live prices, once the doctor is done and nothing is chosen
// yet on an open visit (plan_options, the BC projection: titles, items, prices; no clinical content). Under a
// savepoint, as other optional page reads: a refusal leaves the page readable and the panel says so (null).
async function choosable(db: Db, v: VisitIntake["visit"]): Promise<Plan[] | null> {
  if (v.closed || v.doctor !== "done" || v.selection === "done" || v.selection === "not_needed") return [];
  await db.query("savepoint bc_plans");
  try {
    const r = await planOptions(db, v.id);
    await db.query("release savepoint bc_plans");
    return r.plans;
  } catch (e) {
    await db.query("rollback to savepoint bc_plans");
    if (e instanceof CommandError) return null;
    throw e;
  }
}

// F-allergy: every un-cleared prior allergy (patient_cautions → exam_cautions, 0149), so the BC's "Sama seperti kunjungan
// lalu" shows all of them, not only the latest allergy fact (intake_history). Only for the BC's own open draft; under a
// savepoint like the other optional reads: a refusal leaves the form with the latest fact alone ([]).
async function cautionsFor(db: Db, page: VisitIntake, staffId: string): Promise<Caution[]> {
  if (page.visit.closed || page.intake?.state !== "draft" || page.intake.authorId !== staffId) return [];
  await db.query("savepoint bc_cautions");
  try {
    const r = await patientCautions(db, page.patient.id);
    await db.query("release savepoint bc_cautions");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint bc_cautions");
    if (e instanceof CommandError) return [];
    throw e;
  }
}

// BC Pendamping (HYG-AUDIT-42; K17/K19 commission): the guiding BC of each active plan of the patient at this branch (guiding_bc_plans,
// 0163). Optional like the reads above: a refusal leaves the page readable and the card says so (null).
async function guidingFor(db: Db, visitId: string): Promise<GuidingPlan[] | null> {
  await db.query("savepoint bc_guiding");
  try {
    const r = await guidingBcPlans(db, visitId);
    await db.query("release savepoint bc_guiding");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint bc_guiding");
    if (e instanceof CommandError) return null;
    throw e;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function loadVisit(visitId: string): Promise<VisitData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || c.actingRole !== "bc") return { kind: "forbidden" };
  if (!UUID.test(visitId)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const page = await visitIntake(db, visitId);
      return { kind: "ok" as const, ctx: renderedContext(c), page, staffId: c.staffId, isBc: true, tz: (await getBranch(db, page.visit.branchId))?.timezone ?? "Asia/Jakarta",
        plans: await choosable(db, page.visit), cautions: await cautionsFor(db, page, c.staffId),
        guiding: await guidingFor(db, page.visit.id) };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
