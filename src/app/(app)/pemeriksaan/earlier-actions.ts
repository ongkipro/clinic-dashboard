"use server";
// Read-only actions for the Riwayat side sheet on Lembar Pemeriksaan (Row 22): paging older visits and opening one earlier visit of the same branch.
import { UUID } from "../../../lib/form";
import { type EarlierList, examEarlier, examSheet, type Mark, type SafetyAnswers } from "../../../modules/clinical/exam/exam";
import { getRecord, type RecordAddendum } from "../../../modules/clinical/records/records";
import { patientTreatments, type TreatmentRecord } from "../../../modules/treatment/record";
import { ownRead } from "./own-read";

export type EarlierVisitDetail = {
  visit_id: string;
  checked_in_at: string;
  complaint: string | null;
  facts: { id: string; kind: string; value: string; prior: boolean }[];
  observation: { chips: string[]; note: string | null } | null;
  examination: null | {
    state: "draft" | "signed" | "unfinished";
    author_name: string;
    signed_at: string | null;
    version: number | null;
    subjective: string | null;
    objective: string | null;
    assessment: string | null;
    plan_note: string | null;
    template_key: string | null;
    template_values: Record<string, string>;
    vitals: Record<string, number>;
    icd10_codes: string[];
    marks: Mark[];
    safety_answers: SafetyAnswers;
  };
  addenda: RecordAddendum[] | null;
  treatments: TreatmentRecord[] | null;
};

export async function olderVisitsAction(visit: string, last: string): Promise<EarlierList | null> {
  if (typeof visit !== "string" || !UUID.test(visit) || typeof last !== "string" || !UUID.test(last)) return null;
  return ownRead("earlier-visits", (db) => examEarlier(db, visit, last));
}

export async function earlierVisitAction(visit: string): Promise<EarlierVisitDetail | null> {
  if (typeof visit !== "string" || !UUID.test(visit)) return null;
  const sheet = await ownRead("earlier-sheet", (db) => examSheet(db, visit));
  if (!sheet) return null;
  const record = sheet.examination?.state === "signed"
    ? await ownRead("earlier-record", (db) => getRecord(db, sheet.examination!.id))
    : undefined;
  const allTreatments = await ownRead("earlier-treatments", (db) => patientTreatments(db, sheet.patient.id));
  // The reader gives the 50 newest of this branch: an older visit then says that its treatments could not be read, never that there are none.
  const oldest = allTreatments && allTreatments.length >= 50 ? allTreatments.at(-1)! : null;
  const cut = oldest !== null && Date.parse(oldest.finished_at) > Date.parse(sheet.visit.checked_in_at);
  const sent = sheet.intake?.state === "sent" ? sheet.intake : null;
  const exam = sheet.examination;
  return {
    visit_id: sheet.visit.id,
    checked_in_at: sheet.visit.checked_in_at,
    complaint: sent ? sent.complaint : null,
    facts: sent ? sent.facts.map((f) => ({ id: f.id, kind: f.kind, value: f.verification?.corrected_value ?? f.value, prior: f.prior })) : [],
    observation: sent ? sent.observation : null,
    examination: exam ? {
      state: exam.state,
      author_name: exam.author_name,
      signed_at: exam.signed_at,
      version: exam.version,
      subjective: exam.subjective,
      objective: exam.objective,
      assessment: exam.assessment,
      plan_note: exam.plan_note,
      template_key: exam.template_key,
      template_values: exam.template_values,
      vitals: exam.vitals,
      icd10_codes: exam.icd10_codes,
      marks: exam.marks,
      safety_answers: exam.safety_answers,
    } : null,
    addenda: record === undefined ? [] : record ? (record.addenda ?? []) : null,
    treatments: allTreatments && !cut ? allTreatments.filter((t) => t.visit_id === visit) : null,
  };
}
