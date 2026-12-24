// Clinical records (PR-13, CLIN-014, CLIN-023, PR-49, PR-3; T-053): signing with a second-factor step-up,
// corrections as versions within 48 h of signing, later only a signed addendum (Permenkes 24/2022 Pasal 30(6),
// HYG-AUDIT-55 / 0169: the record_late_correction path is retired), the patient record copy (logged, rendered as a PDF here) and retention. Every call runs inside
// withTenantContext; the database decides authority. Writers go through runCommand (idempotency key, go-live
// gate); their stored results hold ids and codes only.
import type pg from "pg";
import { type StepUp, verifyStepUp } from "../../../auth/server";
import { CommandError, runCommand, type ErrorCode, type Json } from "../../../lib/command";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import type { Mark, SafetyAnswers, SafetyQuestion } from "../exam/exam";
import type { CORRECTION_STATES, RECORD_VERSION_KINDS } from "../schema";
import { renderPdf, type PdfLine } from "./pdf";

const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);

export class RecordError extends CommandError {
  constructor(code: ErrorCode, readonly reason?: string) {
    super(code);
  }
}
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CommandError) throw e;
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new RecordError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}
async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, sql: string, args: unknown[]) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<T>(db, { command: name, key, body }, async (c) => ((await c.query(sql, args)).rows[0]?.r ?? null) as T));
  if (!out.ok) throw out.error;
  return { result: out.result, replayed: out.replayed };
}

// ── Signing (PR-13, PR-3) ────────────────────────────────────────────────────────────────────────
// The step-up proof (19:87 "PIN/OTP"; HYG-026): only the auth factory issues it (`stepUp(headers, code)` after a
// current TOTP for the signed-in session, or `freshStepUp(headers)` within 10 minutes of that session's last step-up).
// verifyStepUp binds it to the auth session this transaction is bound to (requestContext → withTenantContext), the
// account it acts for, the deadline and a still-live session; a literal, cast or other session's proof is refused.
// The database cannot verify a code: it requires the factor to be enrolled and the actor to act as Dokter.
// `shown` (HYG-AUDIT-90, 0191): the examination's updated_at as the page showed it (text, microseconds kept); a draft saved since is
// refused inside the signing transaction (ERR_VERSION_CONFLICT stale_version). A screen always passes it; a caller without a screen
// (the demo seed, tests) signs what is stored. `parts` (0338): the sheet's shown_parts, for the marks, verified facts and safety answers.
export type { StepUp };
export async function signRecord(db: pg.ClientBase, key: string, examId: string, stepUp: StepUp, shown?: string, parts?: string) {
  if (!(await verifyStepUp(db, stepUp))) throw new RecordError("ERR_FORBIDDEN", "step_up_required");
  const out = shown === undefined
    ? await command<string>(db, "record_sign", key, { examination_id: examId }, `select record_sign($1) as r`, [examId])
    : parts === undefined
      ? await command<string>(db, "record_sign", key, { examination_id: examId, shown }, `select record_sign($1, $2::timestamptz) as r`, [examId, shown])
      : await command<string>(db, "record_sign", key, { examination_id: examId, shown, parts }, `select record_sign($1, $2::timestamptz, $3) as r`, [examId, shown, parts]);
  return { versionId: out.result, replayed: out.replayed };
}

// ── Corrections (PR-13, CLIN-023) ────────────────────────────────────────────────────────────────
export type CorrectionDelta = {
  subjective?: string | null; objective?: string | null; assessment?: string | null; plan_note?: string | null;
  template_key?: string | null; template_values?: Record<string, string>; vitals?: Record<string, number>; icd10_codes?: string[];
};
// After 48 h record_correct refuses with ERR_VERSION_CONFLICT correction_window_closed (0169): only an addendum is left.
export type CorrectionOutcome = { kind: "version"; id: string };
// `seen`: the version the page showed. The form posts every field, so one written over a newer version would put its old text back: refused
// (ERR_VERSION_CONFLICT stale_version). record_correct locks the version it follows, so the number it wrote decides; the caller's transaction ends.
export async function correctRecord(db: pg.ClientBase, key: string, examId: string, delta: CorrectionDelta | Record<string, unknown>, reason: string, seen?: number) {
  const out = await command<CorrectionOutcome>(db, "record_correct", key, { examination_id: examId, delta: delta as Json, reason },
    `select record_correct($1, $2::jsonb, $3) as r`, [examId, JSON.stringify(delta), reason]);
  if (seen !== undefined) {
    const { rows } = await db.query<{ version: number }>(`select version from record_versions where id = $1`, [out.result.id]);
    if (rows[0]?.version !== seen + 1) throw new RecordError("ERR_VERSION_CONFLICT", "stale_version");
  }
  return { ...out.result, replayed: out.replayed };
}

// ── Adendum (Pasal 16(1)-(3), 30(4); HYG-AUDIT-55 / 0169) ────────────────────────────────────────────
// A new signed note on a signed examination: body and reason, by a doctor acting at its branch, with the same TOTP step-up as
// signing (verified here, inside the tenant transaction). The examination and its versions never change; insert-only.
export async function addRecordAddendum(db: pg.ClientBase, key: string, examId: string, body: string, reason: string, stepUp: StepUp) {
  if (!(await verifyStepUp(db, stepUp))) throw new RecordError("ERR_FORBIDDEN", "step_up_required");
  const out = await command<{ id: string; seq: number }>(db, "record_addendum", key, { examination_id: examId, body, reason },
    `select record_addendum_add($1, $2, $3) as r`, [examId, body, reason]);
  return { ...out.result, replayed: out.replayed };
}

// ── Readers ──────────────────────────────────────────────────────────────────────────────────────
export type RecordContent = {
  subjective: string | null; objective: string | null; assessment: string | null; plan_note: string | null; template_key: string | null;
  template_values: Record<string, string>; vitals: Record<string, number>; icd10_codes: string[]; marks: Mark[]; verifications: unknown[];
  // 0219: the doctor's safety answers, and the parts written after the visit closed; absent when there are none.
  safety_answers?: SafetyAnswers; added_after_close?: string[];
};
export type RecordVersion = {
  id: string; version: number; kind: (typeof RECORD_VERSION_KINDS)[number]; content: RecordContent; content_hash: string; delta?: Partial<RecordContent>;
  reason?: string; approval_id?: string; created_by: string; created_as: "doctor"; created_at: string;
};
export type RecordCorrection = {
  id: string; state: (typeof CORRECTION_STATES)[number]; delta: Partial<RecordContent>; reason: string; approval_id: string; requested_by: string;
  requested_at: string; decided_at?: string; version_id?: string;
};
export type RecordAddendum = {
  id: string; seq: number; body: string; reason: string; content_hash: string; base_version_id: string; created_by: string; created_as: "doctor";
  created_at: string; author_name: string;
};
export type SignedRecord = {
  id: string; visit_id: string; patient_id: string; author_id: string; signed_at: string; signed_by: string; signed_as: "doctor"; content_hash: string;
  current: RecordContent; versions: RecordVersion[]; corrections: RecordCorrection[]; addenda: RecordAddendum[];
};
// A signed record with every version (audited clinical read).
export async function getRecord(db: pg.ClientBase, examId: string): Promise<SignedRecord> {
  return (await call(() => db.query(`select record_get($1) as r`, [examId]))).rows[0].r as SignedRecord;
}

// The earliest disposal date (local date of the last visit + 25 years), as YYYY-MM-DD.
export async function retentionUntil(db: pg.ClientBase, patientId: string): Promise<string> {
  return (await call(() => db.query(`select retention_until($1)::text as r`, [patientId]))).rows[0].r as string;
}

// ── Patient copy (PR-49) ─────────────────────────────────────────────────────────────────────────
// PMK 24/2022 Pasal 26(6) minimum content (HYG-AUDIT-22 review F3): identity, examination results, diagnosis,
// treatment/procedures performed and prescriptions, the plan, and the health worker's name and signature. The
// signature is the attestation of the TOTP-signed record (Pasal 31 makes an electronic signature optional): signer,
// role, verified SIP if stored, signed time, version and content hash. No image is drawn. Dates in the branch zone.
export type CopyData = {
  request_id: string; requested_at: string; clinic: string; timezone: string | null;
  patient: { name: string; mrn: string; birth_date: string };
  scope?: { all_branches: boolean | null; consented_on: string | null; branch_name: string }; // 0248; all_branches null: made before it
  records: {
    checked_in_at: string; branch_name: string; timezone: string; author_name: string; signed_at: string; signed_as: string; signer_name: string;
    signer_sip: string | null; version: number; version_at: string; version_hash: string; content: Omit<RecordContent, "marks" | "verifications">;
    treatments: { name: string; outcome: string; finished_at: string; performer: string | null;
      notes?: { version: number; kind: string; body: string; reason: string | null; signed_at: string; signed_as: string; signed_by: string; content_hash: string }[] }[];
    prescriptions: { name: string; quantity: string | number; signa: string; external_use: boolean }[];
    addenda?: Pick<RecordAddendum, "seq" | "body" | "reason" | "content_hash" | "created_at" | "author_name">[];
  }[];
};
const SECTIONS: ["subjective" | "objective" | "assessment" | "plan_note", string][] = [["subjective", "Subjektif"], ["objective", "Hasil pemeriksaan (objektif)"], ["assessment", "Asesmen"], ["plan_note", "Rencana"]];
const SAFETY: Record<SafetyQuestion, string> = { allergy: "Alergi", medication: "Obat yang dipakai", pregnancy: "Hamil atau menyusui", isotretinoin: "Isotretinoin", blood_thinner: "Pengencer darah",
  thick_scar: "Bekas luka menebal", cold_sore: "Herpes bibir", infection: "Infeksi di area tindakan",
  other_clinic: "Perawatan di klinik lain dalam 4 minggu terakhir", sunburn: "Kulit terbakar matahari atau baru berjemur", nerve_muscle: "Penyakit saraf atau otot", implant: "Alat atau logam yang ditanam di tubuh" };
const ANSWER = { yes: "ya", no: "tidak", unknown: "tidak tahu" };
const safetyDetail = (x: { note?: string; last?: string }) => { const d = [x.last && `terakhir minum ${x.last.split("-").reverse().join("-")}`, x.note].filter(Boolean).join(", "); return d ? ` (${d})` : ""; };
const PARTS: Record<string, string> = { subjective: "Subjektif", objective: "Objektif", assessment: "Asesmen", plan_note: "Rencana", template_key: "Templat", template_values: "Templat", vitals: "Tanda vital",
  icd10_codes: "Diagnosis", marks: "Peta", verifications: "Keputusan catatan pasien", safety_answers: "Pertanyaan keselamatan" };
const VITAL_LABEL: Record<string, string> = { td_sistolik: "TD sistolik", td_diastolik: "TD diastolik", nadi: "Nadi", suhu_c10: "Suhu (x10 C)", berat_kg: "Berat (kg)" };
const OUTCOME: Record<string, string> = { completed: "selesai", medical_stop: "dihentikan atas pertimbangan medis", clinic_stop: "dihentikan oleh klinik", patient_stop: "dihentikan atas permintaan pasien" };
const SIGNER_ROLE: Record<string, string> = { doctor: "Dokter", nurse: "Perawat", therapist: "Terapis" };
const NOTE_KIND: Record<string, string> = { original: "Catatan tindakan", correction: "Koreksi catatan tindakan", addendum: "Adendum catatan tindakan" };
const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };
const zone = (tz: string | null | undefined) => tz || "Asia/Jakarta";
const day = (iso: string, tz?: string | null) => new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: zone(tz) }).format(new Date(iso));
export const at = (iso: string, tz?: string | null) =>
  `${new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: zone(tz) }).format(new Date(iso))} ${ZONE[zone(tz)] ?? zone(tz)}`;

export function copyLines(d: CopyData): PdfLine[] {
  const lines: PdfLine[] = [
    { text: `Salinan Rekam Medis - ${d.clinic}`, bold: true },
    { text: `Pasien: ${d.patient.name} (${d.patient.mrn}), lahir ${d.patient.birth_date}` },
    { text: `Dibuat ${day(d.requested_at, d.timezone)} - nomor permintaan ${d.request_id}` },
  ];
  // What the copy holds stands on it (ACCESS-02): a copy of one branch must not read as the whole record.
  if (d.scope?.all_branches) lines.push({ text: `Isi: rekam medis di semua cabang, dengan persetujuan pasien tanggal ${day(`${d.scope.consented_on}T00:00:00Z`, "UTC")}` });
  else if (d.scope?.all_branches === false) lines.push({ text: `Isi: rekam medis di cabang ${d.scope.branch_name} saja` });
  lines.push({ text: "" });
  if (d.records.length === 0) lines.push({ text: "Belum ada rekam medis yang ditandatangani." });
  for (const r of d.records) {
    lines.push({ text: `Kunjungan ${day(r.checked_in_at, r.timezone)} - ${r.branch_name} - ${r.author_name}`, bold: true });
    for (const [k, label] of SECTIONS) if (r.content[k]) lines.push({ text: `${label}: ${r.content[k]}` });
    const tpl = Object.entries(r.content.template_values ?? {}).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "");
    for (const [k, v] of tpl) {
      const label = k.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
      lines.push({ text: `${label}: ${v}` });
    }
    const vit = Object.entries(r.content.vitals ?? {});
    if (vit.length) lines.push({ text: `Tanda vital: ${vit.map(([k, v]) => `${VITAL_LABEL[k] ?? k} ${v}`).join(", ")}` });
    lines.push({ text: `Diagnosis (ICD-10): ${r.content.icd10_codes?.length ? r.content.icd10_codes.join(", ") : "-"}` });
    const safety = (Object.keys(SAFETY) as SafetyQuestion[]).filter((q) => r.content.safety_answers?.[q]).map((q) => `${SAFETY[q]}: ${ANSWER[r.content.safety_answers![q]!.a]}${safetyDetail(r.content.safety_answers![q]!)}`);
    if (safety.length) lines.push({ text: `Pertanyaan keselamatan: ${safety.join("; ")}` });
    if (r.content.added_after_close?.length) lines.push({ text: `Ditulis setelah kunjungan ditutup: ${[...new Set(r.content.added_after_close.map((k) => PARTS[k] ?? k))].join(", ")}` });
    lines.push({ text: `Tindakan: ${r.treatments.length ? r.treatments.map((t) => `${t.name} (${OUTCOME[t.outcome] ?? t.outcome}, ${day(t.finished_at, r.timezone)}${t.performer ? `, oleh ${t.performer}` : ""})`).join("; ") : "-"}` });
    // The signed notes of who gave each treatment (0242), every version, each with its own signature line.
    for (const t of r.treatments) for (const n of t.notes ?? []) {
      lines.push({ text: `${NOTE_KIND[n.kind] ?? n.kind} - ${t.name}, versi ${n.version}`, bold: true });
      for (const ln of n.body.split(/\r?\n/)) lines.push({ text: ln });
      lines.push({ text: `${n.reason ? `Alasan: ${n.reason} - ` : ""}Ditandatangani secara elektronik oleh ${n.signed_by}, ${SIGNER_ROLE[n.signed_as] ?? n.signed_as}, pada ${at(n.signed_at, r.timezone)}, sidik isi ${n.content_hash.slice(0, 16)}` });
    }
    lines.push({ text: `Pengobatan (resep): ${r.prescriptions.length ? r.prescriptions.map((p) => `${p.name} ${p.quantity}, ${p.signa}${p.external_use ? " (obat luar)" : ""}`).join("; ") : "-"}` });
    lines.push({
      text: `Ditandatangani secara elektronik oleh ${r.signer_name}, ${SIGNER_ROLE[r.signed_as] ?? r.signed_as}${r.signer_sip ? `, SIP ${r.signer_sip}` : ""}, pada ${at(r.signed_at, r.timezone)}`
        + ` - versi ${r.version}${r.version > 1 ? ` (koreksi ${at(r.version_at, r.timezone)})` : ""}, sidik isi ${r.version_hash.slice(0, 16)}`,
    });
    // Adendum (0169): after the signed content, oldest first; each its own signature line. The content above never changes.
    for (const a of r.addenda ?? []) {
      lines.push({ text: `Adendum ${a.seq} - ${a.author_name}, ${at(a.created_at, r.timezone)}`, bold: true });
      for (const ln of a.body.split(/\r?\n/)) lines.push({ text: ln });
      lines.push({ text: `Alasan: ${a.reason} - ditandatangani secara elektronik, sidik isi ${a.content_hash.slice(0, 16)}` });
    }
    lines.push({ text: "" });
  }
  return lines;
}

// Logs the request (content-free), then renders the signed records of the patient's merge cluster. A retry with
// the same key replays the logged request and renders it again. `consentedOn` (YYYY-MM-DD): the day the patient agreed that records of the other
// branches go along (ACCESS-02, 0248); without it the copy holds only the active branch's records.
export async function requestRecordCopy(db: pg.ClientBase, key: string, patientId: string, reason: string, consentedOn: string | null = null) {
  const out = await command<{ request_id: string; record_count: number }>(db, "record_copy_request", key, { patient_id: patientId, reason, ...(consentedOn ? { consented_on: consentedOn } : {}) },
    `select record_copy_request($1, $2, $3::date) as r`, [patientId, reason, consentedOn]);
  const data = (await call(() => db.query(`select record_copy_data($1) as r`, [out.result.request_id]))).rows[0].r as CopyData;
  return { requestId: out.result.request_id, recordCount: out.result.record_count, pdf: renderPdf(copyLines(data)), replayed: out.replayed };
}
