"use client";
import { Field } from "../../../components/ui/field";
import { FormSelect } from "../../../components/ui/form-select";
import type { RenderedContext } from "../../../modules/org/context/context";
import { PaperSheet } from "../pelimpahan/forms";
import { markFreeCareAction, withdrawFreeCareAction } from "./free-care-actions";

type P = { ctx: RenderedContext; visit: string; item: string; name: string };
export function FreeCareForm({ ctx, visit, item, name, causes }: P & { causes: { id: string; label: string }[] }) {
  return (
    <PaperSheet ctx={ctx} action={markFreeCareAction} label="Tanpa Tagihan" name={`Tandai ${name} tanpa tagihan`} save="Tandai Tanpa Tagihan" hidden={{ visit, item }}
      note="Pakai bila tindakan ini menangani keluhan atau insiden dari perawatan sebelumnya. Pasien tidak ditagih, dan sesi paketnya tidak terpakai.">{(typed) => (
        <Field label="Untuk keluhan atau insiden yang mana">{(c) => (
          <FormSelect {...c} name="cause" required defaultValue={typed("cause", causes.length === 1 ? causes[0].id : "")}>
            <option value="" disabled>Pilih keluhan atau insiden</option>
            {causes.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </FormSelect>
        )}</Field>
    )}</PaperSheet>
  );
}
export function FreeCareUndo({ ctx, visit, item, name }: P) {
  return (
    <PaperSheet ctx={ctx} action={withdrawFreeCareAction} label="Cabut Tanda" name={`Cabut tanda tanpa tagihan ${name}`} save="Cabut Tanda" hidden={{ visit, item }}
      note={`${name} kembali ditagih seperti biasa.`}>{() => null}</PaperSheet>
  );
}
