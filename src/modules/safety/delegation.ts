// Written delegation, device lines and doctors' papers (0231; RULES-BUILD P22, rules CLINICAL-22, 31, 32, 33). The database decides authority.
// A missing delegation only warns until the facility head sets the date from which it holds the start (delegation_holds); the additional-competence
// letter and the practice places never hold anything. No setting is suggested: a previous device line is shown as what was written down.
import type pg from "pg";
import type { Json } from "../../lib/command";
import type { Category } from "../catalog/service/floor";
import type { SaidAnswer, Said } from "../treatment/advice";
import type { StrengthAsk, StrengthRef } from "../treatment/device-fields";
import type { Rescue } from "../treatment/starting-values";
import type { Outcome } from "../treatment/treatment";
import { command, read } from "./safety";

export type DelegationState = "valid" | "ending" | "future" | "expired" | "doctor_left" | "doctor_unlicensed" | "revoked";
export type Delegation = { id: string; staff_id: string; staff_name: string; category: Category; doctor_name: string; valid_from: string; valid_until: string; paper_ref: string;
  state: DelegationState; revoked_at?: string; revoke_reason?: string };
export type ToConfirm = { execution_id: string; visit_id: string; treatment: string; patient_name: string; patient_mrn: string; performer_name: string; mine: boolean;
  finished_at: string; outcome: string; stop_reason?: string };
export type DelegationOverview = { role: string; today: string; can_write: boolean; can_hold: boolean; hold_from: string | null;
  staff: { id: string; name: string; categories: Category[] }[]; doctors: { id: string; name: string }[]; delegations: Delegation[]; to_confirm: ToConfirm[] };
export const delegationOverview = (db: pg.ClientBase) => read<DelegationOverview>(db, `select delegation_overview() as r`, []);

export type DelegationInput = { staffId: string; category: string; validFrom: string; validUntil: string; paperRef: string; doctorId?: string };
export async function recordDelegation(db: pg.ClientBase, key: string, branchId: string, d: DelegationInput) {
  const p: Record<string, Json> = { staff_id: d.staffId, category: d.category, valid_from: d.validFrom, valid_until: d.validUntil, paper_ref: d.paperRef };
  if (d.doctorId) p.doctor_id = d.doctorId;
  const out = await command<string>(db, "delegation_record", key, { branch_id: branchId, delegation: p }, `select delegation_record($1, $2::jsonb) as r`, [branchId, JSON.stringify(p)]);
  return { delegationId: out.result, replayed: out.replayed };
}
export async function revokeDelegation(db: pg.ClientBase, key: string, id: string, reason: string) {
  const out = await command(db, "delegation_revoke", key, { delegation_id: id, reason }, `select delegation_revoke($1, $2::jsonb) as r`, [id, JSON.stringify({ reason })]);
  return { replayed: out.replayed };
}
/** `from` null: a missing delegation only warns again. */
export async function setDelegationHold(db: pg.ClientBase, key: string, branchId: string, from: string | null, reason: string) {
  const p: Record<string, Json> = { reason, ...(from ? { from } : {}) };
  const out = await command<string>(db, "delegation_hold_set", key, { branch_id: branchId, hold: p }, `select delegation_hold_set($1, $2::jsonb) as r`, [branchId, JSON.stringify(p)]);
  return { holdId: out.result, replayed: out.replayed };
}
export async function confirmTreatment(db: pg.ClientBase, key: string, executionId: string, note?: string) {
  const p: Record<string, Json> = note ? { note } : {};
  const out = await command<string>(db, "treatment_confirm", key, { execution_id: executionId, body: p }, `select treatment_confirm($1, $2::jsonb) as r`, [executionId, JSON.stringify(p)]);
  return { confirmationId: out.result, replayed: out.replayed };
}

// ── The device line of a treatment ───────────────────────────────────────────────────────────────────────────────
/** `fields`: the settings in fields (0487); null on a line written as text. `settings` is always readable. `checked`: the unusual strength the person confirmed (0678). */
export type DeviceLine = { id: string; device_id: string; device: string; type?: string; area: string; settings: string; fields?: Record<string, string> | null; checked?: StrengthAsk | null; /** who confirmed it, when that is not `by` */ checked_by?: string | null; by: string; at: string };
/** The questions of the examination whose "ya" the room reads (0678). */
export type ToldQuestion = "sunburn" | "infection" | "cold_sore" | "thick_scar" | "implant";
/** 0344: `rescue` is what happens when filler blocks a vessel; `advice` is what the patient said, null until the branch confirmed Angka Awal Klinis. */
export type RoomNotes = { rescue: Rescue | null; advice: Said | null; /** 0678: the "ya" answers of this visit's examination. */ said?: Partial<Record<ToldQuestion, SaidAnswer>>; hold: boolean; away: string[]; devices: { id: string; label: string; overdue: boolean; down?: boolean; type?: string; due?: { kind: "calibration" | "maintenance"; on: string }[] | null }[]; // 0238: `due`, the checks past their date
  items: { plan_item_id: string; category: Category | null; uses_device: boolean; device_types?: string[]; delegations: { staff_id: string; name: string; state: "valid" | "expired" | "missing" }[];
    confirmed: { by: string; at: string; note: string | null } | null; lines: DeviceLine[]; observations?: import("../treatment/record").Observation[] | null; /** 0678 */ strength?: StrengthRef[]; previous: { id: string; device_id: string; area: string; settings: string; fields?: Record<string, string> | null; at: string; outcome: Outcome | null; stop_reason: string | null }[] }[] };
export const roomNotes = (db: pg.ClientBase, visitId: string) => read<RoomNotes>(db, `select treatment_room_notes($1) as r`, [visitId]);
/** One area: its settings in fields or, for a device without fields, as text. `copiedFrom`: an earlier line of this patient on this device, `confirmed` by whoever used it today. */
export type DeviceArea = { area: string; settings?: string; fields?: Record<string, string>; copiedFrom?: string; confirmed?: boolean; /** "Angka ini benar": exactly what was shown */ checked?: StrengthAsk };
const areaJson = (x: DeviceArea): Record<string, Json> => ({ area: x.area, ...(x.fields ? { fields: x.fields } : { settings: x.settings ?? "" }), ...(x.copiedFrom ? { copied_from: x.copiedFrom, confirmed: x.confirmed === true } : {}), ...(x.checked ? { checked: x.checked } : {}) });
export async function recordDeviceLine(db: pg.ClientBase, key: string, executionId: string, l: DeviceArea & { deviceId: string; corrects?: string }) {
  const p: Record<string, Json> = { device_id: l.deviceId, ...areaJson(l), ...(l.corrects ? { corrects: l.corrects } : {}) };
  const out = await command<string>(db, "device_line_record", key, { execution_id: executionId, line: p }, `select device_line_record($1, $2::jsonb) as r`, [executionId, JSON.stringify(p)]);
  return { lineId: out.result, replayed: out.replayed };
}
/** Every area of one device in one save: all or none. */
export async function recordDeviceLines(db: pg.ClientBase, key: string, executionId: string, deviceId: string, areas: DeviceArea[]) {
  const p: Record<string, Json> = { device_id: deviceId, areas: areas.map(areaJson) };
  const out = await command<string[]>(db, "device_lines_record", key, { execution_id: executionId, lines: p }, `select device_lines_record($1, $2::jsonb) as r`, [executionId, JSON.stringify(p)]);
  return { lineIds: out.result, replayed: out.replayed };
}
/** Isi Tembakan: the shots or lines of areas that were written down without them; the settings stay and no reason is asked (0678). */
export async function recordDeviceCounts(db: pg.ClientBase, key: string, executionId: string, counts: { line: string; count: string }[]) {
  const p = counts.map(({ line, count }) => ({ line, count }));
  const out = await command<string[]>(db, "device_counts_record", key, { execution_id: executionId, counts: p }, `select device_counts_record($1, $2::jsonb) as r`, [executionId, JSON.stringify(p)]);
  return { lineIds: out.result, replayed: out.replayed };
}

// ── Competence letters and practice places ───────────────────────────────────────────────────────────────────────
export type CompetenceDoctor = { staff_id: string; name: string; branches: string[]; letter: { number: string; issuer: string; expires_on: string } | null;
  state: "missing" | "expired" | "ending" | "valid"; outside: number | null; stated_on: string | null; places: number; too_many: boolean };
export type CompetenceOverview = { today: string; doctors: CompetenceDoctor[]; shared_heads: { name: string; branches: string[] }[] };
export const competenceOverview = (db: pg.ClientBase) => read<CompetenceOverview>(db, `select staff_competence_overview() as r`, []);
export async function recordCompetence(db: pg.ClientBase, key: string, staffId: string, l: { number: string; issuer: string; expiresOn: string }) {
  const p = { number: l.number, issuer: l.issuer, expires_on: l.expiresOn };
  const out = await command<string>(db, "staff_competence_record", key, { staff_id: staffId, letter: p }, `select staff_competence_record($1, $2::jsonb) as r`, [staffId, JSON.stringify(p)]);
  return { letterId: out.result, replayed: out.replayed };
}
export async function setPracticePlaces(db: pg.ClientBase, key: string, staffId: string, outside: number) {
  const out = await command<string>(db, "staff_practice_places_set", key, { staff_id: staffId, outside }, `select staff_practice_places_set($1, $2) as r`, [staffId, outside]);
  return { id: out.result, replayed: out.replayed };
}
