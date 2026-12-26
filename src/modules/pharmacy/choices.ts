// The BC's answers at Diskusi Pilihan besides the selection (17:120, 17:341; N01, migration 0215): a package of the plan the patient takes (the cashier sells
// it) and "Pasien Tidak Membeli" with a fixed reason word. Every call runs inside withTenantContext; the database decides authority (a BC, at the active
// branch, on an open visit whose doctor is done). Writers go through runCommand: the same key twice answers once.
import type pg from "pg";
import { runCommand, type Json } from "../../lib/command";
import { planOptions } from "../clinical/exam/exam";
import { restOf } from "../clinical/exam/plan-state";
import type { QueueVisit } from "../clinical/intake/intake";
import { assertProductionGoLive } from "../vendor/profile/profile";
import { PharmacyError } from "./pharmacy";
import type { NO_PURCHASE_REASONS } from "./schema";
import { refusals } from "../refusals";

export type NoPurchaseReason = (typeof NO_PURCHASE_REASONS)[number];

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);
const { call } = refusals(PharmacyError, KNOWN);
async function command(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, sql: string, args: unknown[]) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<string>(db, { command: name, key, body }, async (c) => (await c.query(sql, args)).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { id: out.result, replayed: out.replayed };
}

export const choosePackage = (db: pg.ClientBase, key: string, visitId: string, planItemId: string) =>
  command(db, "visit_package_choose", key, { visit_id: visitId, plan_item_id: planItemId }, `select visit_package_choose($1, $2, $3) as r`, [key, visitId, planItemId]);
export const unchoosePackage = (db: pg.ClientBase, key: string, visitId: string, planItemId: string) =>
  command(db, "visit_package_unchoose", key, { visit_id: visitId, plan_item_id: planItemId }, `select visit_package_unchoose($1, $2) as r`, [visitId, planItemId]);
export const recordNoPurchase = (db: pg.ClientBase, key: string, visitId: string, reason: NoPurchaseReason) =>
  command(db, "visit_no_purchase_record", key, { visit_id: visitId, reason }, `select visit_no_purchase_record($1, $2, $3) as r`, [key, visitId, reason]);
export const withdrawNoPurchase = (db: pg.ClientBase, key: string, visitId: string) =>
  command(db, "visit_no_purchase_withdraw", key, { visit_id: visitId }, `select visit_no_purchase_withdraw($1) as r`, [visitId]);

/** Ubah Pilihan (0615): a chosen treatment the patient does not take after all, and taking it again; both only while the choice has no bill. */
export const withdrawItem = (db: pg.ClientBase, key: string, visitId: string, itemId: string) =>
  command(db, "selection_item_withdraw", key, { visit_id: visitId, selection_item_id: itemId }, `select selection_item_withdraw($1, $2, $3) as r`, [key, visitId, itemId]);
export const chooseItemAgain = (db: pg.ClientBase, key: string, visitId: string, itemId: string) =>
  command(db, "selection_item_choose_again", key, { visit_id: visitId, selection_item_id: itemId }, `select selection_item_choose_again($1, $2) as r`, [visitId, itemId]);
/** What the patient chose on a visit. `fixed`: why it cannot be changed any more; null while it can. */
export type MadeChoice = {
  fixed: "visit_closed" | "nothing_chosen" | "choice_billed" | null;
  items: { id: string; plan_item_id: string | null; name: string; kind: "service" | "product"; quantity: number; price: number | null; state: "chosen" | "withdrawn" | "dropped" | "started" }[];
};
export const madeChoice = (db: pg.ClientBase, visitId: string) =>
  call(async () => (await db.query(`select visit_choice_get($1) as r`, [visitId])).rows[0].r as MadeChoice);

export type VisitChoices = {
  visit_id: string;
  sessions: { service_item_id: string; name: string | null; count: number }[]; // reserved for this visit
  packages: { plan_item_id: string; name: string; sold: boolean }[];
  no_purchase: { reason: NoPurchaseReason; recorded_at: string; recorded_by: string | null } | null;
};
export const visitChoices = (db: pg.ClientBase, visitId: string) =>
  call(async () => (await db.query(`select visit_choices_get($1) as r`, [visitId])).rows[0].r as VisitChoices);

/** Of the open visits the doctor is done with: those whose plan still has something to talk over with a BC (Diskusi Pilihan). A consultation without
    a plan, a patient who bought nothing and a plan of packages with one already taken are not among them. Reads as the BC of the branch; the front desk
    cannot read what was taken (visit_choices_get), so it says so itself: its board knows a package to sell. */
// lazy: two reads per undecided visit of the day; one SQL reader when a branch has dozens at once
export async function waitingForChoice<V extends Pick<QueueVisit, "id" | "closed" | "doctor">>(db: pg.ClientBase, branchId: string, visits: V[],
  packageTaken: (visitId: string) => Promise<boolean> = async (id) => (await visitChoices(db, id)).packages.length > 0): Promise<V[]> {
  const seen = visits.filter((v) => !v.closed && v.doctor === "done");
  if (seen.length === 0) return [];
  const open = new Set((await db.query(`select id from visits where branch_id = $1 and id = any($2::uuid[]) and selection in ('not_started', 'in_progress')`, [branchId, seen.map((v) => v.id)])).rows.map((x) => x.id as string));
  const out: V[] = [];
  for (const v of seen.filter((x) => open.has(x.id))) {
    const items = (await planOptions(db, v.id)).plans.flatMap((p) => p.items).filter((i) => !i.refused && restOf(i) > 0); // paid and given items need no choice (0455)
    if (items.length === 0) continue;
    if (items.every((i) => i.kind === "package") && (await packageTaken(v.id))) continue;
    out.push(v);
  }
  return out;
}
