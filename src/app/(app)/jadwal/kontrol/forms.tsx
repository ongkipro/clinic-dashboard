"use client";
import { Field } from "../../../../components/ui/field";
import { FormSelect } from "../../../../components/ui/form-select";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { PaperSheet } from "../../pelimpahan/forms";
import { closeControlAction } from "./actions";

export function CloseForm({ ctx, id, name }: { ctx: RenderedContext; id: string; name: string }) {
  return (
    <PaperSheet ctx={ctx} action={closeControlAction} label="Selesaikan" name={`Selesaikan permintaan kontrol ${name}`} note="Permintaan ini hilang dari daftar. Petugas ruang melihat hasilnya." hidden={{ request: id }}>{(typed) => (
      <Field label="Hasil">{(c) => (
        <FormSelect {...c} name="outcome" required defaultValue={typed("outcome", "booked")}>
          <option value="booked">Janji kontrol sudah dibuat</option>
          <option value="dropped">Pasien tidak ingin kontrol</option>
        </FormSelect>
      )}</Field>
    )}</PaperSheet>
  );
}
