"use client";
// Nilai Hasil Tahap (CF-8): nothing is chosen beforehand but the stage that waits for the doctor's word.
import { Field } from "../../../../components/ui/field";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { RESULT, type StageGiven } from "../../../../modules/clinical/progress/words";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { PaperSheet } from "../../pelimpahan/forms";
import { evaluationAction } from "./perkembangan-actions";

export function EvaluationForm({ ctx, exam, stages }: { ctx: RenderedContext; exam: string; stages: StageGiven[] }) {
  const id = (x: StageGiven) => `${x.plan_id}.${x.stage}`;
  const due = stages.find((x) => x.due);
  return (
    <PaperSheet ctx={ctx} action={evaluationAction} label="Nilai Hasil Tahap" note="Penilaian dokter sendiri. Penilaian sebelumnya tetap tersimpan." hidden={{ exam }}>
      {(typed) => (
        <>
          <Field label="Tahap">{(c) => <FormSelect {...c} name="stage" required defaultValue={typed("stage", due ? id(due) : stages.length === 1 ? id(stages[0]) : "")}>
            <option value="" disabled>Pilih tahap</option>
            {stages.map((x) => <option key={id(x)} value={id(x)}>{`${x.title}, tahap ${x.stage}${x.finished ? "" : " (belum selesai)"}`}</option>)}
          </FormSelect>}</Field>
          <Field label="Hasilnya">{(c) => <FormSegmented {...c} name="result" allowEmpty clinical defaultValue={typed("result")} options={Object.entries(RESULT).map(([value, label]) => ({ value, label }))} />}</Field>
          <Field label="Langkah berikutnya">{(c) => <textarea {...c} name="next_step" rows={3} required minLength={3} maxLength={500} defaultValue={typed("next_step")} placeholder="Contoh: Lanjut tahap 2, jarak 4 minggu" className={FIELD_TEXTAREA} />}</Field>
        </>
      )}
    </PaperSheet>
  );
}
