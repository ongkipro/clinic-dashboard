// The running plans of a patient (CF-4, 0499): one reader for doctor, BC and front office, the doctor's expected result and stage weeks, what the
// patient hopes for (with the intake), and "Pikir Dulu" / "Jangan ditawari lagi". The database decides who reads which part.
import type pg from "pg";
import { CommandError, type Json } from "../../../lib/command";
import { refusals } from "../../refusals";
import type { Plan } from "../exam/exam";
import type { ItemState } from "../exam/plan-state";
import type { Booked, Goals, PlanExtra, PlanPart } from "./words";

export class PlanError extends CommandError {}
const { call, command } = refusals(PlanError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

export const PLAN_READERS: readonly string[] = ["doctor", "bc", "fo_cashier"];
export type PatientPlans = {
  today: string; patient: { name: string; mrn: string }; clinic: string; legal?: string | null; branch: string; address: string | null; timezone: string; reader: string;
  plans: PlanPart[]; given: Record<string, string[]>; booked: Booked[]; next: { starts_at: string; branch: string } | null; goals: Goals | null;
};
export async function patientPlans(db: pg.ClientBase, patientId: string): Promise<PatientPlans> {
  const r = (await call(() => db.query(`select patient_plans($1) as r`, [patientId]))).rows[0].r as
    Omit<PatientPlans, "plans"> & { plans: Plan[]; states: Record<string, ItemState>; extras: Record<string, PlanExtra> };
  const { plans, states, extras, ...rest } = r;
  return { ...rest, plans: plans.map((p) => ({ ...p, extra: extras[p.id], items: p.items.map((i) => (states[i.id] ? { ...i, state: states[i.id] } : i)) })) };
}

export type GoalsInput = { hope?: string; event_name?: string; event_on?: string; budget_month?: number };
export const setGoals = async (db: pg.ClientBase, intakeId: string, goals: GoalsInput) => { await call(() => db.query(`select intake_goals_set($1, $2::jsonb)`, [intakeId, JSON.stringify(goals)])); };

export type PlanDetails = { expected_result?: string; stage_weeks: Record<string, number>; session_days?: Record<string, number> };
export const setPlanDetails = (db: pg.ClientBase, key: string, examId: string, planId: string, d: PlanDetails) =>
  command<string>(db, "plan_details_set", key, { examination_id: examId, plan_id: planId, details: d as unknown as Json }, `select plan_details_set($1, $2, $3::jsonb) as r`, [examId, planId, JSON.stringify(d)]);

/** Plans that run and what waits for the desk (0648): no condition, note or dose. */
export type UnscheduledPlan = {
  id: string; patient: { id: string; name: string | null; mrn: string } | null; branch_id: string; branch: string; title: string; doctor: string | null; plan_item_id: string; item_id: string; service: string;
  stage: number; left: number; done: number; qty: number; due_on: string; due: boolean;
};
export type PlanCounts = { running: number; booked: number; thinking: number; total: number; due: number };
export const unscheduledPlans = async (db: pg.ClientBase) => (await call(() => db.query(`select plan_unscheduled() as r`))).rows[0].r as PlanCounts & { rows: UnscheduledPlan[] };

export type PlanChoice = { kind: "think"; until_on: string } | { kind: "silent" | "offer"; plan_item_id: string };
export const notePlanChoice = (db: pg.ClientBase, key: string, patientId: string, planId: string, c: PlanChoice) =>
  command<string>(db, "plan_choice_note", key, { patient_id: patientId, plan_id: planId, choice: c as unknown as Json }, `select plan_choice_note($1, $2, $3::jsonb) as r`, [patientId, planId, JSON.stringify(c)]);
