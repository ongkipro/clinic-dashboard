"use client";
// Diambil oleh (P19, 0328): the patient unless somebody else is chosen; then with a name. Both empty is the usual case. The caller keeps the state
// (useTaker), so a refusal gives back what was typed.
import { useState } from "react";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSelect } from "../../../components/ui/form-select";
import { RELATION_LABEL } from "./labels";

type Taker = { relation: string; name: string };
export const useTaker = () => { const [value, change] = useState<Taker>({ relation: "", name: "" }); return { value, change }; };
export const ReceiverFields = ({ value, change }: ReturnType<typeof useTaker>) => (
  <div className="grid min-w-0 gap-3 @t2/page:grid-cols-2">
    <Field label="Diambil oleh">{(c) => (
      <FormSelect {...c} name="relation" defaultValue={value.relation} onChange={(e) => { const relation = e.target.value; change((x) => ({ ...x, relation })); }}>
        <option value="">Pasien sendiri</option>
        {Object.entries(RELATION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </FormSelect>
    )}</Field>
    <Field label="Nama yang mengambil" optional help="Isi bila bukan pasien sendiri.">{(c) => (
      <FormInput {...c} name="receiver" lock="none" minLength={2} maxLength={120} defaultValue={value.name} onChange={(e) => { const name = e.target.value; change((x) => ({ ...x, name })); }} placeholder="Nama lengkap" />
    )}</Field>
  </div>
);
