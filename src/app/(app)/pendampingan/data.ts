// Pendampingan data (UX-7, 19:86, PR-9; T-051): the BC's queue at the active branch and one visit's flow
// page. The BC role only (07:44, nav "BC"); the database decides (pendampingan_visits / pendampingan_visit).
import "server-only";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { catalogOff, planOptions, type Plan, withOff } from "../../../modules/clinical/exam/exam";
import { type Caution, patientCautions, type Queue, queue, type VisitIntake, visitIntake } from "../../../modules/clinical/intake/intake";
import { getBranch } from "../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { CommandError } from "../../../lib/command";
import { type GuidingPlan, guidingBcPlans } from "../../../modules/commission/commission";
import { type PatientPlans, patientPlans } from "../../../modules/clinical/plans/plans";
import { madeChoice, type MadeChoice, type VisitChoices, visitChoices, waitingForChoice } from "../../../modules/pharmacy/choices";
import { packageServices } from "../../../modules/packages/contents";
import { restOf, sellable } from "../../../modules/clinical/exam/plan-state";

export type QueueData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "no-branch" }
  | { kind: "ok"; ctx: RenderedContext; queue: Queue; staffId: string; tz: string; /** who still has to choose; null when it could not be read */ choosing: Set<string> | null };

export async function loadQueue(): Promise<QueueData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || c.actingRole !== "bc") return { kind: "forbidden", role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => {
    const q = await queue(db, c.activeBranchId!);
    return {
      kind: "ok" as const, ctx: renderedContext(c), queue: q, staffId: c.staffId, choosing: await choosingFor(db, c.activeBranchId!, q),
      // the branch's own clock for the arrival times (WIB / WITA / WIT)
      tz: (await getBranch(db, c.activeBranchId!))?.timezone ?? "Asia/Jakarta",
    };
  });
}

// The patients the doctor is done with and who still have to choose, as on Pasien Saya. Optional: a refusal leaves the list readable (null).
async function choosingFor(db: Db, branchId: string, q: Queue): Promise<Set<string> | null> {
  await db.query("savepoint bc_choosing");
  try {
    const r = await waitingForChoice(db, branchId, q.visits);
    await db.query("release savepoint bc_choosing");
    return new Set(r.map((v) => v.id));
  } catch (e) {
    await db.query("rollback to savepoint bc_choosing");
    if (e instanceof CommandError) return null;
    throw e;
  }
}

export type VisitData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "not-found" }
  | { kind: "ok"; ctx: RenderedContext; page: VisitIntake; staffId: string; isBc: boolean; tz: string; plans: Plan[] | null; cautions: Caution[] | null; guiding: GuidingPlan[] | null;
      choices: VisitChoices | null; offered: OfferedPackage[]; /** Null: could not be read. */ running: PatientPlans | null; today: string;
      /** Ubah Pilihan: what was sent to the cashier on this open visit, and the plan items that can still be added to it. Null: nothing sent, or not read. */ made: MadeChoice | null; more: Plan[] };
// A package item of the active plans (N01): offered while the visit is open and the doctor is done, also after the items were sent to the cashier.
export type OfferedPackage = { id: string; name: string; plan: string; price: number | null; services: string[]; /** bought on an earlier visit: taken again only as "Beli Lagi" */ bought: boolean };

// Diskusi Pilihan (C-01): the patient's active plans with live prices, once the doctor is done and nothing is chosen
// yet on an open visit (plan_options, the BC projection: titles, items, prices; no clinical content). Under a
// savepoint, as other optional page reads: a refusal leaves the page readable and the panel says so (null).
export const addable = (plans: Plan[], made: MadeChoice): Plan[] =>
  plans.map((p) => ({ ...p, items: p.items.filter((i) => sellable(i) && !made.items.some((m) => m.plan_item_id === i.id)) })).filter((p) => p.items.length > 0);
const chosen = (v: VisitIntake["visit"]) => v.selection === "done" || v.selection === "not_needed";
async function choosable(db: Db, v: VisitIntake["visit"], choices: VisitChoices | null): Promise<{ plans: Plan[] | null; offered: OfferedPackage[]; made: MadeChoice | null; more: Plan[] }> {
  const none = { made: null, more: [] };
  if (v.closed || v.doctor !== "done") return { plans: [], offered: [], ...none };
  await db.query("savepoint bc_plans");
  try {
    const r = await planOptions(db, v.id);
    const plans = withOff(r.plans, await catalogOff(db));
    const holds = await packageServices(db, plans.flatMap((p) => p.items.filter((i) => i.kind === "package").map((i) => i.item_id)));
    const made = v.selection === "done" ? await madeChoice(db, v.id) : null;
    await db.query("release savepoint bc_plans");
    return {
      made, more: made && !made.fixed ? addable(plans, made) : [],
      plans: chosen(v) ? [] : plans,
      // a package that is not sold any more stays only while the patient has it chosen, so it can be taken back
      offered: plans.flatMap((p) => p.items.filter((i) => i.kind === "package" && !i.refused && (!i.off || choices?.packages.some((x) => x.plan_item_id === i.id))).map((i) => ({ id: i.id, name: i.name, plan: p.title, price: i.unit_price, services: holds[i.item_id] ?? [], bought: restOf(i) === 0 }))),
    };
  } catch (e) {
    await db.query("rollback to savepoint bc_plans");
    if (e instanceof CommandError) return { plans: chosen(v) ? [] : null, offered: [], ...none };
    throw e;
  }
}

// The reserved package sessions, the chosen packages and the no-purchase record of the visit (0215 visit_choices_get). Optional like the reads
// around it: a refusal leaves the page readable (null).
async function choicesFor(db: Db, visitId: string): Promise<VisitChoices | null> {
  await db.query("savepoint bc_choices");
  try {
    const r = await visitChoices(db, visitId);
    await db.query("release savepoint bc_choices");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint bc_choices");
    if (e instanceof CommandError) return null;
    throw e;
  }
}

// F-allergy: every un-cleared prior allergy (patient_cautions → exam_cautions, 0149), so the BC's "Sama seperti kunjungan
// lalu" shows all of them, not only the latest allergy fact (intake_history), and Riwayat never says "Tidak ada alergi" alone while
// one is still recorded. Under a savepoint like the other optional reads: a refusal leaves the page readable (null).
async function cautionsFor(db: Db, page: VisitIntake): Promise<Caution[] | null> {
  await db.query("savepoint bc_cautions");
  try {
    const r = await patientCautions(db, page.patient.id);
    await db.query("release savepoint bc_cautions");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint bc_cautions");
    if (e instanceof CommandError) return null;
    throw e;
  }
}

// BC Pembimbing (HYG-AUDIT-42; K17/K19 commission): the guiding BC of each active plan of the patient at this branch (guiding_bc_plans,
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

// What the patient hopes for and the running plans (CF-4, patient_plans): optional like the reads above.
async function runningFor(db: Db, patientId: string): Promise<PatientPlans | null> {
  await db.query("savepoint bc_running");
  try {
    const r = await patientPlans(db, patientId);
    await db.query("release savepoint bc_running");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint bc_running");
    if (e instanceof CommandError) return null;
    throw e;
  }
}
const branchToday = async (db: Db, branchId: string) =>
  (await db.query(`select (clock_timestamp() at time zone b.timezone)::date::text as d from branches b where b.id = $1`, [branchId])).rows[0].d as string;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function loadVisit(visitId: string): Promise<VisitData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || c.actingRole !== "bc") return { kind: "forbidden", role: c?.actingRole };
  if (!UUID.test(visitId)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const page = await visitIntake(db, visitId);
      const choices = await choicesFor(db, page.visit.id);
      return { kind: "ok" as const, ctx: renderedContext(c), page, staffId: c.staffId, isBc: true, tz: (await getBranch(db, page.visit.branchId))?.timezone ?? "Asia/Jakarta",
        ...(await choosable(db, page.visit, choices)), choices, cautions: await cautionsFor(db, page),
        guiding: await guidingFor(db, page.visit.id), running: await runningFor(db, page.patient.id), today: await branchToday(db, page.visit.branchId) };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
