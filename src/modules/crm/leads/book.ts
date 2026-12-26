// Lead to booking in one path (PLAN 23, PR-29): match the patient when the lead has none, mark the lead contacted when it is new, make the
// appointment, and move the lead to Booking with that appointment, all in one transaction under one key. Each step is the existing command, so
// each keeps its own role, branch, slot and stage checks (DEC-104: a staff member confirms the step; nothing moves by itself).
import { createHash } from "node:crypto";
import type pg from "pg";
import { lockClinic, runCommand } from "../../../lib/command";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { book, type BookingChannel } from "../../scheduling/booking/booking";
import { LeadError, leadGet, setLeadStage, updateLead } from "./leads";

export type LeadBooking = { leadId: string; patientId: string; branchId: string; versionId: string; startsAt: Date; staffId: string | null; channel: BookingChannel; note: string | null };
export async function bookLead(db: pg.ClientBase, key: string, i: LeadBooking) {
  await assertProductionGoLive(db);
  const body = { lead_id: i.leadId, patient_id: i.patientId, branch_id: i.branchId, version_id: i.versionId, start: i.startsAt.toISOString(), staff_id: i.staffId, channel: i.channel,
    note: i.note ? createHash("sha256").update(i.note).digest("hex") : null };
  const out = await runCommand<string>(db, { command: "lead.book", key, body }, async (c) => {
    await lockClinic(c); // two bookings of one lead are decided one after the other
    const { lead, can_write } = await leadGet(c, i.leadId);
    if (!can_write) throw new LeadError("ERR_FORBIDDEN");
    if (lead.stage !== "new" && lead.stage !== "contacted") throw new LeadError("ERR_INVALID_INPUT", "lead_booked");
    if (lead.patient_id && lead.patient_id !== i.patientId) throw new LeadError("ERR_INVALID_INPUT", "other_patient");
    if (lead.branch_id && lead.branch_id !== i.branchId) throw new LeadError("ERR_INVALID_INPUT", "other_branch");
    if (!lead.patient_id) await updateLead(c, i.leadId, { action: "match", patientId: i.patientId });
    if (lead.stage === "new") await setLeadStage(c, key, i.leadId, { to: "contacted" });
    const b = await book(c, key, { branchId: i.branchId, patientId: i.patientId, versionId: i.versionId, startsAt: i.startsAt, staffId: i.staffId, channel: i.channel, note: i.note });
    await setLeadStage(c, `${key}.booked`, i.leadId, { to: "booked", appointmentId: b.appointmentId });
    return b.appointmentId;
  });
  if (!out.ok) throw out.error;
  return { appointmentId: out.result, replayed: out.replayed };
}
