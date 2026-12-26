"use client";
// Surat Kompetensi forms (0231), on the sheet of Pelimpahan Tindakan.
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { CompetenceDoctor } from "../../../../modules/safety/delegation";
import { PaperSheet } from "../../pelimpahan/forms";
import { letterAction, placesAction } from "./actions";

type P = { ctx: RenderedContext; doctor: CompetenceDoctor; /** behind the "..." of the row: not what is missing */ menu?: boolean };
const more = (d: CompetenceDoctor) => `Aksi lain untuk ${d.name}`;
export function LetterForm({ ctx, doctor, menu }: P) {
  return (
    <PaperSheet ctx={ctx} action={letterAction} menu={menu ? more(doctor) : undefined} label={doctor.letter ? "Perbarui Surat" : "Catat Surat"} name={`${doctor.letter ? "Perbarui" : "Catat"} surat kompetensi ${doctor.name}`} hidden={{ staff: doctor.staff_id }}
      note="Surat kompetensi tambahan untuk pelayanan estetika. Surat yang lama tetap tersimpan.">{(typed) => (
      <>
        <Field label="Nomor surat">{(c) => <input {...c} name="number" required minLength={2} maxLength={80} defaultValue={typed("number")} placeholder="Tulis nomor di surat" className={FIELD_INPUT} />}</Field>
        <Field label="Penerbit">{(c) => <input {...c} name="issuer" required minLength={2} maxLength={120} defaultValue={typed("issuer")} placeholder="Tulis nama penerbit surat" className={FIELD_INPUT} />}</Field>
        <Field label="Berlaku sampai">{(c) => <FormDatePicker {...c} name="expires_on" required defaultValue={typed("expires_on")} />}</Field>
      </>
    )}</PaperSheet>
  );
}
export function PlacesForm({ ctx, doctor, menu }: P) {
  return (
    <PaperSheet ctx={ctx} action={placesAction} menu={menu ? more(doctor) : undefined} label="Catat Tempat Praktik" name={`Catat tempat praktik ${doctor.name}`} hidden={{ staff: doctor.staff_id }} note="Isi sesuai keterangan dokter. Cabang klinik ini dihitung otomatis.">{(typed) => (
      <Field label="Jumlah tempat praktik di luar klinik ini">{(c) => <FormInput {...c} lock="digits" name="outside" required defaultValue={typed("outside", doctor.outside?.toString())} placeholder="Contoh: 1" />}</Field>
    )}</PaperSheet>
  );
}
