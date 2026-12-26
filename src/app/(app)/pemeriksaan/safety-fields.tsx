"use client";
// The doctor's safety questions inside the examination form (AU-clinical-6): one Simpan stores them with the examination. Nothing blocks: an open question is
// counted before signing; an answer that was ticked and not saved makes the form unsaved, and the signature waits for that.
import { useId, useState } from "react";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import type { SafetyAnswers, SafetyQuestion } from "../../../modules/clinical/exam/exam";
import { ANSWERS, DOCTOR_HINT, DOCTOR_QUESTION } from "./safety";

const hint = "m-0 text-sm text-muted-foreground";
export type Safety = { questions: SafetyQuestion[]; stored: SafetyAnswers; allergies?: string[]; today: string };

/** `answer`: the state of the form. `allergies`: the ones on record, said beside a "Tidak" that contradicts them. */
export function SafetyFields({ questions, stored, allergies = [], today, answer }: Safety & { answer: { ok?: string; n?: number; values?: Record<string, string> } }) {
  const [a, setA] = useState<Partial<Record<SafetyQuestion, string>>>(() => Object.fromEntries(questions.map((q) => [q, stored[q]?.a ?? ""])));
  const id = useId();
  const [seen, setSeen] = useState(answer.n ?? 0);
  const [base, setBase] = useState(stored); // what these fields were filled from: a refresh that brings another tab's answers must not count as seen
  if ((answer.n ?? 0) !== seen) { setSeen(answer.n ?? 0); if (answer.ok) setBase(stored); }
  const typed = answer.values;
  return (
    <fieldset className="@container m-0 grid min-w-0 gap-3 border-0 p-0">
      <legend className="mb-1 text-sm font-semibold text-foreground">Pertanyaan keselamatan</legend>
      <p className={hint}>Tanyakan sebelum tindakan. Jawaban tidak menahan tindakan; dokter yang memutuskan.</p>
      <input type="hidden" name="answers_shown" value={JSON.stringify(base)} />
      {questions.map((q) => (
        <div key={q} role="group" aria-labelledby={`${id}-${q}`} className="grid min-w-0 items-center gap-x-4 gap-y-1.5 border-t border-border pt-3 @min-[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <span className="grid min-w-0 gap-0.5">
            <span id={`${id}-${q}`} className={FIELD_LABEL}>{DOCTOR_QUESTION[q]}</span>
            {DOCTOR_HINT[q] && <span className={hint}>{DOCTOR_HINT[q]}</span>}
          </span>
          {/* named only once answered: a question that a new plan item adds is open, not an unsaved change */}
          <FormSegmented name={a[q] ? `a_${q}` : undefined} value={a[q] ?? ""} onValueChange={(v) => setA((x) => ({ ...x, [q]: v }))} options={ANSWERS} allowEmpty={!stored[q]} aria-labelledby={`${id}-${q}`} />
          {a[q] === "yes" && (
            <input name={`note_${q}`} maxLength={200} required={q === "allergy"} minLength={q === "allergy" ? 2 : undefined} defaultValue={typed?.[`note_${q}`] ?? stored[q]?.note ?? ""} aria-label={`Keterangan: ${DOCTOR_QUESTION[q]}`}
              placeholder={q === "allergy" ? "Nama alerginya, contoh: penisilin" : "Keterangan (boleh kosong)"} className={`${FIELD_INPUT} @min-[36rem]:col-start-2`} />
          )}
          {q === "isotretinoin" && a[q] === "yes" && (
            <Field label="Terakhir minum" help="Boleh kosong. Isi hari ini bila masih diminum." className="@min-[36rem]:col-start-2">
              {(c) => <FormDatePicker {...c} name="last_isotretinoin" max={today} defaultValue={typed?.last_isotretinoin ?? stored[q]?.last ?? ""} />}
            </Field>
          )}
          {q === "allergy" && a[q] === "no" && allergies.length > 0 && (
            <p className="m-0 text-sm font-medium [overflow-wrap:anywhere] @min-[36rem]:col-start-2">{`Alergi ${allergies.join(", ")} masih tercatat. Bila sudah tidak benar, hapus di kotak alergi di atas.`}</p>
          )}
        </div>
      ))}
    </fieldset>
  );
}
