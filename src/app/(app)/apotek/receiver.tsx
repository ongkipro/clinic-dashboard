"use client";
// Diambil oleh (P19, 0328): the patient unless somebody else is chosen; then with a name. Both empty is the usual case. The caller keeps the state
// (useTaker), so a refusal gives back what was typed.
import { useState } from "react";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSelect } from "../../../components/ui/form-select";
import { RELATION_LABEL } from "./labels";

type Taker = { relation: string; name: string; reference: string };
const NOBODY: Taker = { relation: "", name: "", reference: "" };
/** `parcel` (GW-6): the courier of the patient's previous item today, already filled in. */
export const useTaker = (parcel?: { relation: string; name: string; reference?: string | null } | null) => {
  const [value, change] = useState<Taker>(parcel ? { relation: parcel.relation, name: parcel.name, reference: parcel.reference ?? "" } : NOBODY);
  return { value, change };
};
export const ReceiverFields = ({ value, change, wrong }: ReturnType<typeof useTaker> & { /** the refusal, by input name */ wrong?: Record<string, string> }) => (
  <div className="grid min-w-0 gap-3 @t2/page:grid-cols-2">
    <Field label="Diambil oleh" error={wrong?.relation}>{(c) => (
      <FormSelect {...c} name="relation" defaultValue={value.relation} onChange={(e) => { const relation = e.target.value; change((x) => ({ ...x, relation })); }}>
        <option value="">Pasien sendiri</option>
        {Object.entries(RELATION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </FormSelect>
    )}</Field>
    <Field label={value.relation === "kurir" ? "Kurir dan nama pengantar" : "Nama yang mengambil"} optional={value.relation === ""} error={wrong?.receiver} help={value.relation === "kurir" ? "Contoh: JNE, Budi." : "Isi bila bukan pasien sendiri."}>{(c) => (
      <FormInput {...c} name="receiver" lock="none" minLength={2} maxLength={120} defaultValue={value.name} onChange={(e) => { const name = e.target.value; change((x) => ({ ...x, name })); }} placeholder={value.relation === "kurir" ? "Jasa kirim, nama" : "Nama lengkap"} />
    )}</Field>
    {value.relation === "kurir" && (
      <Field label="Nomor resi" optional error={wrong?.reference} help="Kosongkan bila kurir klinik sendiri.">{(c) => (
        <FormInput {...c} name="reference" lock="none" minLength={3} maxLength={60} defaultValue={value.reference} onChange={(e) => { const reference = e.target.value; change((x) => ({ ...x, reference })); }} placeholder="Nomor resi" />
      )}</Field>
    )}
  </div>
);
