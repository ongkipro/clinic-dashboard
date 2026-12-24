"use client";
// The signed correction of the performer, or of the assistant (0347), in the shared sheet; what was typed survives a refusal, the code never.
import { useId } from "react";
import { Field } from "../../../components/ui/field";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import { PaperSheet } from "../pelimpahan/forms";
import { NoAuthenticator, TotpField } from "../pemeriksaan/forms";
import { assistantAction, performerAction } from "./performer-actions";

export function PerformerForm({ ctx, execution, name, people, factor = true, assistant }: { ctx: RenderedContext; execution: string; name: string; people: { id: string; name: string }[];
  /** False: the account has no authenticator, so no code is asked and the way to set it up is shown. */ factor?: boolean;
  /** The assistant instead of the performer; `none`: "nobody assisted" can be chosen. */ assistant?: { none: boolean } }) {
  const id = useId();
  const w = assistant
    ? { label: "Koreksi Asisten", name: `Koreksi asisten ${name}`, note: "Pakai bila nama asisten salah atau lupa dicatat. Catatan lama tetap tersimpan. Bila klinik memberi komisi asisten, komisinya ikut nama yang benar.",
        who: "Yang membantu tindakan", example: "Contoh: Lupa dicatat saat mulai" }
    : { label: "Koreksi Pelaksana", name: `Koreksi pelaksana ${name}`, note: "Pakai bila nama pelaksana salah dipilih. Nama lama tetap tersimpan. Komisi baru pindah setelah manajer atau Keuangan mengajukannya.",
        who: "Yang mengerjakan tindakan", example: "Contoh: Salah pilih nama saat mulai" };
  return (
    <PaperSheet ctx={ctx} action={assistant ? assistantAction : performerAction} label={w.label} name={w.name} save="Tanda Tangani Koreksi" note={w.note} hidden={{ execution }}>{(typed) => (
      <>
        <Field label={w.who}>{(c) => (
          <FormSelect {...c} name="staff" required defaultValue={typed("staff")}>
            <option value="">Pilih staf</option>
            {assistant?.none && <option value="none">Tidak ada asisten</option>}
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder={w.example} className={FIELD_INPUT} />}</Field>
        {factor ? <TotpField id={id} hint="6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir." /> : <NoAuthenticator />}
      </>
    )}</PaperSheet>
  );
}
