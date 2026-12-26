"use client";
// "Tahu klinik dari mana?" inside a larger form, with "Diajak oleh" only while the answer may be Rujukan. It posts `source` and the fields of InviterField.
import { useState } from "react";
import { PATIENT_SOURCE, PATIENT_SOURCES } from "../../modules/crm/sources/labels";
import { Field } from "../ui/field";
import { FormSelect } from "../ui/form-select";
import { InviterField } from "./inviter-field";

export const SourceSelect = ({ value, onChange, label = "Tahu klinik dari mana? (opsional)", help, empty = "Belum ditanyakan" }: {
  value: string; onChange?: (v: string) => void; label?: string; help?: string; empty?: string;
}) => (
  <Field label={label} help={help}>
    {(c) => (
      <FormSelect {...c} name="source" {...(onChange ? { value, onChange: (e: { target: { value: string } }) => onChange(e.target.value) } : { defaultValue: value })}>
        <option value="">{empty}</option>
        {PATIENT_SOURCES.map((k) => <option key={k} value={k}>{PATIENT_SOURCE[k]}</option>)}
      </FormSelect>
    )}
  </Field>
);

export function SourceFields({ source, lead, inviter, inviterName, mayKnow }: { source?: string; lead?: string; inviter?: string; inviterName?: string; mayKnow?: boolean }) {
  const [now, setNow] = useState(source ?? "");
  return (
    <>
      <SourceSelect value={now} onChange={setNow} help={lead ? "Terisi dari lead. Ubah bila pasien menjawab lain." : undefined} />
      {lead && <input type="hidden" name="source_lead" value={lead} />}
      {(now === "" || now === "referral") && <InviterField value={inviter} name={inviterName} mayKnow={mayKnow} />}
    </>
  );
}
