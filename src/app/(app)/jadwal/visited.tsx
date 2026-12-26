"use client";
import { useState } from "react";
import { Field } from "../../../components/ui/field";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import { PaperSheet } from "../pelimpahan/forms";
import { visitedAction } from "./visited-actions";

/** Tutup janji of a patient who was treated on another visit that day (P07). `lead`: the manager or the owner may also let the ordinary rule stand. */
/** `forfeits`: false when the terms of this DP have no forfeit, so nothing here says it is lost (DEPOSIT-16). */
/** `noDp`: nothing was paid for this booking, so nothing is asked or said about a DP (0368). */
/** `waits`: the clinic is the cause, so the patient chooses balance or money and nobody else decides (0325, 0390). */
export function VisitedForm({ ctx, id, lead: chooses, forfeits, noDp = false, waits = false }: { ctx: RenderedContext; id: string; lead: boolean; forfeits: boolean; noDp?: boolean; waits?: boolean }) {
  const lead = chooses && !noDp && !waits;
  return (
    <PaperSheet ctx={ctx} action={visitedAction} label="Datang, Layanan Tidak Dilakukan" save="Tutup Janji" hidden={{ id, ...(lead ? {} : { outcome: "balance" }) }}
      note={waits ? "Janji ditutup dan slotnya dilepas. Klinik yang mengganti petugas, atau petugas, ruang, atau alatnya tidak tersedia, jadi DP tidak hangus: pasien memilih saldo atau uang kembali." : lead || noDp ? "Janji ditutup dan slotnya dilepas." : "Janji ditutup dan slotnya dilepas. DP masuk saldo pasien, tidak hangus."}>{(typed) => (lead ? <Lead typed={typed} forfeits={forfeits} /> : null)}</PaperSheet>
  );
}
function Lead({ typed, forfeits }: { typed: (name: string, first?: string) => string; forfeits: boolean }) {
  const [out, setOut] = useState(typed("outcome", "balance"));
  return (
    <>
      <Field label="DP pasien">{(c) => (
        <FormSelect {...c} name="outcome" required value={out} onValueChange={setOut}>
          <option value="balance">Masuk saldo pasien</option>
          <option value="forfeit">{forfeits ? "Hangus, dicatat tidak datang" : "Masuk saldo, dicatat tidak datang"}</option>
        </FormSelect>
      )}</Field>
      <Field label="Alasan" optional={out === "balance"}>{(c) => (
        <input {...c} name="reason" required={out === "forfeit"} minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Contoh: Pasien membiarkan slot kosong" className={FIELD_INPUT} />
      )}</Field>
    </>
  );
}
