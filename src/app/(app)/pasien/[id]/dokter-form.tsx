"use client";
// Pilih Dokter Utama (CF-9): a choice of the doctors of this branch; the doctor of the running plan is named in the list and not chosen beforehand.
import { Field } from "../../../../components/ui/field";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../components/ui/form-select";
import type { MainDoctor } from "../../../../modules/clinical/doctors/doctors";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { PaperSheet } from "../../pelimpahan/forms";
import { mainDoctorAction } from "./dokter-actions";

export function MainDoctorForm({ ctx, patient, d }: { ctx: RenderedContext; patient: string; d: MainDoctor }) {
  return (
    <PaperSheet ctx={ctx} action={mainDoctorAction} label={d.now ? "Ganti Dokter Utama" : "Pilih Dokter Utama"} hidden={{ patient, seen: d.seen ?? "" }}
      note="Ditawarkan pertama saat membuat janji. Pasien tetap boleh memilih dokter lain.">
      {(typed) => (
        <>
          <Field label="Dokter">{(c) => <FormSelect {...c} name="doctor" required defaultValue={typed("doctor")}>
            <option value="" disabled>Pilih dokter</option>
            {d.doctors.filter((x) => x.id !== d.now?.id).toSorted((a, b) => Number(b.id === d.plan?.id) - Number(a.id === d.plan?.id)).map((x) => <option key={x.id} value={x.id}>{`${x.name}${x.id === d.plan?.id ? " (dokter rencananya)" : ""}`}</option>)}
            {d.now && <option value="none">Tanpa dokter utama</option>}
          </FormSelect>}</Field>
          <Field label="Alasannya">{(c) => <FormSegmented {...c} name="why" allowEmpty defaultValue={typed("why")} options={[{ value: "wish", label: "Keinginan pasien" }, { value: "plan", label: "Mengikuti rencana" }]} />}</Field>
        </>
      )}
    </PaperSheet>
  );
}
