"use client";
// The signed correction of the performer, in the shared sheet; what was typed survives a refusal, the code never.
import { useId } from "react";
import { Field } from "../../../components/ui/field";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import { PaperSheet } from "../pelimpahan/forms";
import { NoAuthenticator, TotpField } from "../pemeriksaan/forms";
import { performerAction } from "./performer-actions";

export function PerformerForm({ ctx, execution, name, people, factor = true }: { /** False: the account has no authenticator, so no code is asked and the way to set it up is shown. */ factor?: boolean; ctx: RenderedContext; execution: string; name: string; people: { id: string; name: string }[] }) {
  const id = useId();
  return (
    <PaperSheet ctx={ctx} action={performerAction} label="Koreksi Pelaksana" name={`Koreksi pelaksana ${name}`} save="Tanda Tangani Koreksi"
      note="Pakai bila nama pelaksana salah dipilih. Nama lama tetap tersimpan. Komisi baru pindah setelah manajer atau Keuangan mengajukannya." hidden={{ execution }}>{(typed) => (
      <>
        <Field label="Yang mengerjakan tindakan">{(c) => (
          <FormSelect {...c} name="staff" required defaultValue={typed("staff")}>
            <option value="">Pilih staf</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Contoh: Salah pilih nama saat mulai" className={FIELD_INPUT} />}</Field>
        {factor ? <TotpField id={id} hint="6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir." /> : <NoAuthenticator />}
      </>
    )}</PaperSheet>
  );
}
