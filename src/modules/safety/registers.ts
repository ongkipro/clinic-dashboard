// The rest of the safety registers (0227; GAPS N15, RULES-BUILD P22): the outside reports of an incident, what Catat Insiden takes from a stopped treatment or a
// complaint, the question on a MERAH complaint, the two printed versions, the list of the emergency kit and the places whose temperature is read. The
// database decides authority; nothing here is sent outside the clinic.
import type pg from "pg";
import type { Json } from "../../lib/command";
import { command, type Incident, type KitState, read, type ReportChannel, type ReportLine } from "./safety";

export type ReportLineInput = { channel: ReportChannel; recipient: string; dueOn?: string; batchNo?: string };
export async function addReportLine(db: pg.ClientBase, key: string, incidentId: string, l: ReportLineInput) {
  const p: Record<string, Json> = { channel: l.channel, recipient: l.recipient };
  if (l.dueOn) p.due_on = l.dueOn;
  if (l.batchNo) p.batch_no = l.batchNo;
  const out = await command<string>(db, "incident_report_line_add", key, { incident_id: incidentId, report: p }, `select incident_report_line_add($1, $2::jsonb) as r`, [incidentId, JSON.stringify(p)]);
  return { lineId: out.result, replayed: out.replayed };
}
export type ReportLineStep = { step: "send"; sentOn: string; reference?: string } | { step: "number"; reference: string } | { step: "withdraw"; reason: string };
export async function stepReportLine(db: pg.ClientBase, key: string, incidentId: string, lineId: string, s: ReportLineStep) {
  const p: Record<string, Json> = s.step === "send" ? { sent_on: s.sentOn, ...(s.reference ? { reference: s.reference } : {}) } : s.step === "number" ? { reference: s.reference } : { reason: s.reason };
  const out = await command(db, "incident_report_line_step", key, { incident_id: incidentId, line_id: lineId, step: s.step, body: p },
    `select incident_report_line_step($1, $2, $3, $4::jsonb) as r`, [incidentId, lineId, s.step, JSON.stringify(p)]);
  return { replayed: out.replayed };
}

export type IncidentPrefill = { patient_id: string; visit_id?: string; name: string; mrn: string; at: string; treatment?: string; outcome?: string; text?: string; recorded: boolean };
export const incidentPrefill = (db: pg.ClientBase, from: { executionId: string } | { complaintId: string }) =>
  read<IncidentPrefill>(db, `select incident_prefill($1, $2) as r`, ["executionId" in from ? from.executionId : null, "complaintId" in from ? from.complaintId : null]);

export type IncidentPrint = Partial<Incident> & Pick<Incident, "id" | "classification" | "occurred_at" | "reported_at" | "reported_as" | "state" | "summary" | "immediate_response" | "has_patient"> & {
  outside: boolean; clinic: string; branch: string; address?: string | null; printed_by?: string; reports: ReportLine[];
};
export const incidentPrint = (db: pg.ClientBase, incidentId: string, outside: boolean) => read<IncidentPrint>(db, `select incident_print($1, $2) as r`, [incidentId, outside]);

// "Catat sebagai insiden?" on a MERAH complaint (CLINICAL-28).
export type ComplaintIncident = { ask: boolean; recorded: boolean; incident_id?: string; reason?: string; answered_name?: string; answered_at?: string };
export const complaintIncident = (db: pg.ClientBase, taskId: string) => read<ComplaintIncident>(db, `select complaint_incident_state($1) as r`, [taskId]);
export async function declineIncident(db: pg.ClientBase, key: string, taskId: string, reason: string) {
  const out = await command<string>(db, "complaint_incident_decline", key, { task_id: taskId, reason }, `select complaint_incident_decline($1, $2::jsonb) as r`, [taskId, JSON.stringify({ reason })]);
  return { answerId: out.result, replayed: out.replayed };
}

// ── Emergency kit and temperatures ───────────────────────────────────────────────────────────────────────────────
export const kitNotice = (db: pg.ClientBase) => read<KitState>(db, `select emergency_kit_notice() as r`, []);
export async function setKitList(db: pg.ClientBase, key: string, branchId: string, l: { place: string; contents: string }) {
  const out = await command<string>(db, "emergency_kit_list_set", key, { branch_id: branchId, list: l }, `select emergency_kit_list_set($1, $2::jsonb) as r`, [branchId, JSON.stringify(l)]);
  return { listId: out.result, replayed: out.replayed };
}
// Limits in tenths of a degree; at least one of the two.
export type PlaceInput = { id?: string; name: string; kind: "fridge" | "room" | "freezer"; low?: number; high?: number; active?: boolean };
export async function setPlace(db: pg.ClientBase, key: string, branchId: string, i: PlaceInput) {
  const p: Record<string, Json> = { name: i.name, kind: i.kind };
  if (i.id) p.id = i.id;
  if (i.low !== undefined) p.low = i.low;
  if (i.high !== undefined) p.high = i.high;
  if (i.active !== undefined) p.active = i.active;
  const out = await command<string>(db, "temperature_place_set", key, { branch_id: branchId, place: p }, `select temperature_place_set($1, $2::jsonb) as r`, [branchId, JSON.stringify(p)]);
  return { placeId: out.result, replayed: out.replayed };
}
