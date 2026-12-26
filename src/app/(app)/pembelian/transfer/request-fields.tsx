"use client";
// The fields of a written request for medicine (0247), in Kirim Transfer and on the transfer itself.
import { useState } from "react";
import { Field } from "../../../../components/ui/field";
import { FileInput } from "../../../../components/ui/file-input";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SHORTAGE } from "../labels";

export const FILES = "application/pdf,image/png,image/jpeg";
export const FILE_HELP = "PDF, PNG, atau JPEG, paling besar 5 MB.";

/** The written request of the receiving branch's pharmacist (STOCK-17), alone on a transfer or inside Kirim Transfer. Nothing here is required there. */
export function RequestFields({ err, today, required = true }: { err: Record<string, string>; today: string; required?: boolean }) {
  const [why, setWhy] = useState("");
  const [picked, setOn] = useState<string | null>(null);
  const on = picked ?? today; // today of the receiving branch, also after another one is chosen, until a date is picked
  return (
    <>
      <Field label="Mengapa diminta dari cabang lain" optional={!required} error={err.shortage}>{(c) => (
        <FormSelect {...c} name="shortage" required={required} value={why} onChange={(e) => setWhy(e.target.value)}>
          <option value="">Pilih alasan</option>
          {Object.entries(SHORTAGE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </FormSelect>
      )}</Field>
      <Field label="Nomor permintaan" optional={!required} error={err.request_no}>{(c) => <input {...c} name="request_no" required={required} maxLength={60} placeholder="Contoh: 012/APT/2026" className={FIELD_INPUT} />}</Field>
      <Field label="Tanggal permintaan" optional={!required} error={err.requested_on}>{(c) => <FormDatePicker {...c} name="requested_on" required={required} value={on} onValueChange={setOn} />}</Field>
      <Field label="Apoteker cabang tujuan" optional={!required} error={err.pharmacist} help="Yang menandatangani permintaannya.">{(c) => <input {...c} name="pharmacist" required={required} maxLength={120} placeholder="Masukkan nama lengkap" className={FIELD_INPUT} />}</Field>
      <Field label="Foto atau PDF permintaan" optional error={err.file} help={FILE_HELP}>{(c) => <FileInput {...c} name="file" accept={FILES} />}</Field>
    </>
  );
}
