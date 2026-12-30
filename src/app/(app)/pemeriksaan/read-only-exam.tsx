// Read-only view of an examination and its signed addenda: shared by the examination page and the side sheet of earlier visits.
import { useId } from "react";
import { Disclosure } from "../../../components/ui/disclosure";
import type { Mark, SafetyAnswers, SafetyQuestion } from "../../../modules/clinical/exam/exam";
import type { RecordAddendum, RecordContent } from "../../../modules/clinical/records/records";
import { momentAt } from "../branch-time";
import { formatDose, formatVital, ICD10, SECTION_LABEL, templateNames, templateValues, UNIT_LABEL, VITALS } from "./labels";
import { answerText, DOCTOR_QUESTION } from "./safety";
import { PART } from "./section";

const muted = "m-0 text-sm text-muted-foreground";
const h3 = "m-0 text-sm font-semibold text-foreground";

export type ReadOnlyContent = Pick<RecordContent, "subjective" | "objective" | "assessment" | "plan_note" | "template_key" | "template_values" | "vitals" | "icd10_codes">;

export function ReadOnlyExam({ exam }: { exam: ReadOnlyContent & { marks?: Mark[]; safety_answers?: SafetyAnswers } }) {
  const tpl = exam.template_key;
  const blank = !tpl && !Object.keys(SECTION_LABEL).some((k) => exam[k as keyof typeof SECTION_LABEL]) && Object.keys(exam.vitals).length === 0
    && exam.icd10_codes.length === 0 && !exam.marks?.length && Object.keys(exam.safety_answers ?? {}).length === 0;
  if (blank) return <p className={muted}>Tidak ada catatan, tanda vital, atau diagnosis yang diisi.</p>;
  return (
    <div className="grid min-w-0 gap-2">
      {tpl && <p className="m-0"><strong>Templat:</strong> {[templateNames(tpl, exam.template_values), templateValues(tpl, exam.template_values)].filter(Boolean).join(" · ")}</p>}
      {(Object.keys(SECTION_LABEL) as (keyof typeof SECTION_LABEL)[]).filter((k) => exam[k]).map((k) => (
        <p key={k} className="m-0 [overflow-wrap:anywhere]"><strong>{SECTION_LABEL[k]}:</strong> {exam[k]}</p>
      ))}
      {Object.keys(exam.vitals).length > 0 && <p className="m-0 tabular-nums"><strong>Tanda vital:</strong> {VITALS.filter((v) => exam.vitals[v.key] != null).map((v) => `${v.label} ${formatVital(v.key, exam.vitals[v.key])} ${v.unit}`).join(" · ")}</p>}
      {exam.icd10_codes.length > 0 && <p className="m-0"><strong>ICD-10:</strong> {exam.icd10_codes.map((c) => `${c} ${ICD10.find((x) => x[0] === c)?.[1] ?? ""}`.trim()).join(", ")}</p>}
      {(Object.keys(DOCTOR_QUESTION) as SafetyQuestion[]).filter((q) => exam.safety_answers?.[q]).map((q) => (
        <p key={q} className="m-0 [overflow-wrap:anywhere]"><strong>{DOCTOR_QUESTION[q]}</strong> {answerText(exam.safety_answers![q]!)}</p>
      ))}
      {exam.marks && exam.marks.length > 0 && <p className="m-0"><strong>Peta:</strong> {exam.marks.length} titik{exam.marks.some((m) => m.dose_micro != null) ? ` (${exam.marks.filter((m) => m.dose_micro != null).map((m) => `${formatDose(m.dose_micro!)} ${UNIT_LABEL[m.dose_unit!]}`).join(", ")})` : ""}</p>}
    </div>
  );
}

// Adendum (0169): after the signed content, oldest first, each with its author, time, reason and signature hash.
export function Addenda({ addenda, tz }: { addenda: RecordAddendum[]; tz: string }) {
  const id = useId();
  if (addenda.length === 0) return null;
  return (
    <section aria-labelledby={id} className={PART}>
      <h3 id={id} className={h3}>Adendum</h3>
      <ol className="m-0 grid min-w-0 list-none gap-3 p-0">
        {addenda.map((a) => (
          <li key={a.id} className="grid min-w-0 gap-1">
            <span className="font-semibold">{`Adendum ${a.seq} · ${a.author_name}`} <span className="text-sm font-normal text-muted-foreground">{momentAt(a.created_at, tz)}</span></span>
            <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{a.body}</p>
            <p className={`${muted} [overflow-wrap:anywhere]`}>{`Alasan: ${a.reason} · ditandatangani`}</p>
            <Disclosure summary="Detail teknis"><p className={`${muted} [overflow-wrap:anywhere]`}>{`Kode isi: ${a.content_hash.slice(0, 12)}`}</p></Disclosure>
          </li>
        ))}
      </ol>
    </section>
  );
}
