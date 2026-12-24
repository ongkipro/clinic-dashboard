"use client";
import { Field } from "../../../components/ui/field";
import { FormSelect } from "../../../components/ui/form-select";
import type { RenderedContext } from "../../../modules/org/context/context";
import { PaperSheet } from "../pelimpahan/forms";
import { doctorStopAction, doctorWithdrawAction } from "./deposit-stop-action";
import { STOP_LABEL } from "./deposit-stop-labels";

export function DoctorStop({ ctx, visit, cause }: { ctx: RenderedContext; visit: string; cause: "doctor" | "declined" | null }) {
  return (
    <PaperSheet ctx={ctx} action={doctorStopAction} label={cause ? "Pastikan Alasan" : "Layanan Tidak Dilakukan"} save="Simpan" hidden={{ visit }}
      note="Kasir lalu menanyakan ke pasien: DP disimpan sebagai saldo atau uangnya dikembalikan.">{(typed) => (
      <Field label="Alasannya">{(c) => (
        <FormSelect {...c} name="cause" required defaultValue={typed("cause", cause ?? "")}>
          <option value="" disabled>Pilih alasan</option>
          <option value="doctor">{STOP_LABEL.doctor}</option>
          <option value="declined">{STOP_LABEL.declined}</option>
        </FormSelect>
      )}</Field>
    )}</PaperSheet>
  );
}
export function DoctorWithdraw({ ctx, visit }: { ctx: RenderedContext; visit: string }) {
  return (
    <PaperSheet ctx={ctx} action={doctorWithdrawAction} label="Catatan Ini Salah" name="Tarik catatan kasir" save="Tarik Catatan" hidden={{ visit }}
      note="Pakai bila layanan yang dipesan tetap dilakukan. Catatan kasir ditarik.">{() => null}</PaperSheet>
  );
}
