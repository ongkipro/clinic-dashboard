"use client";
// Shared guardian fields for Pendaftaran Pasien, Lengkapi Data, Ubah Data and Kartu Wali.
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormSelect } from "../../../../components/ui/form-select";
import { GUARDIAN_DOC, RELATION } from "../[id]/labels";

export function isMinor(birth: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) return false;
  const [y, m, d] = birth.split("-").map(Number);
  const now = new Date();
  const eighteen = new Date(y + 18, m - 1, d);
  return eighteen > now;
}

export type GuardianFieldValues = { g_name?: string; g_relation?: string; g_phone?: string; g_document?: string };
export type GuardianFieldErrors = { g_name?: string; g_relation?: string; g_phone?: string; g_document?: string };

export function GuardianFields({ values: v = {}, errors: err = {} }: { values?: GuardianFieldValues; errors?: GuardianFieldErrors }) {
  return (
    <>
      <Field label="Nama wali" error={err.g_name}>{(c) => <FormInput {...c} lock="letters" name="g_name" defaultValue={v.g_name ?? ""} placeholder="Masukkan nama lengkap wali" autoComplete="off" />}</Field>
      <div className="grid min-w-0 gap-4 min-[700px]:grid-cols-2 items-start">
        <Field label="Hubungan" error={err.g_relation}>
          {(c) => (
            <FormSelect {...c} name="g_relation" defaultValue={v.g_relation ?? "ibu"}>
              {Object.entries(RELATION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}
        </Field>
        <Field label="HP wali" optional error={err.g_phone}>{(c) => <FormInput {...c} lock="phone" name="g_phone" defaultValue={v.g_phone ?? ""} placeholder="Contoh: 081234567890" autoComplete="off" />}</Field>
        <Field label="Dokumen wali yang dilihat" optional error={err.g_document}>
          {(c) => (
            <FormSelect {...c} name="g_document" defaultValue={v.g_document ?? ""}>
              <option value="">Belum dilihat</option>
              {Object.entries(GUARDIAN_DOC).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}
        </Field>
      </div>
    </>
  );
}
