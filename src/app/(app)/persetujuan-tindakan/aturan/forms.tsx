"use client";
// One rule of Aturan Persetujuan in the shared sheet: from when, or not used.
import { useState } from "react";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { ConsentRule, RuleState } from "../../../../modules/clinical/consent/rules";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { PaperSheet } from "../../pelimpahan/forms";
import { ruleAction } from "../paper-actions";

const WORDS: Record<ConsentRule, { name: string; on: string; off: string }> = {
  text: { name: "Ubah teks persetujuan", on: "Pakai teks baru", off: "Pakai teks lama" },
  bc_body_photos: { name: "Ubah foto badan untuk BC", on: "BC boleh melihat foto badan", off: "BC hanya melihat foto wajah" },
};
type Typed = (name: string, first?: string) => string;
export function RuleForm({ ctx, rule, today, r }: { ctx: RenderedContext; rule: ConsentRule; today: string; r: RuleState }) {
  return (
    <PaperSheet ctx={ctx} action={ruleAction} label="Ubah Aturan" name={WORDS[rule].name} note="Yang sudah ditandatangani atau dibuka sebelumnya tidak berubah." hidden={{ rule }}>
      {(typed) => <RuleFields typed={typed} rule={rule} today={today} r={r} />}
    </PaperSheet>
  );
}
function RuleFields({ typed, rule, today, r }: { typed: Typed; rule: ConsentRule; today: string; r: RuleState }) {
  const [mode, setMode] = useState(typed("mode", r.on || r.from ? "off" : "on"));
  return (
    <>
      <Field label="Aturan cabang ini">{(c) => (
        <FormSelect {...c} name="mode" required value={mode} onValueChange={setMode}>
          {!r.on && <option value="on">{WORDS[rule].on}</option>}
          <option value="off">{WORDS[rule].off}</option>
        </FormSelect>
      )}</Field>
      {mode === "on" && <Field label="Berlaku mulai">{(c) => <FormDatePicker {...c} name="from" required min={today} defaultValue={typed("from", today)} />}</Field>}
      {mode === "on" && rule === "text" && (
        <>
          <Field label="Ahli hukum yang membaca teksnya">{(c) => <input {...c} name="read_by" required minLength={3} maxLength={120} defaultValue={typed("read_by")} placeholder="Tulis nama lengkap" className={FIELD_INPUT} />}</Field>
          <Field label="Dibaca pada">{(c) => <FormDatePicker {...c} name="read_on" required max={today} defaultValue={typed("read_on")} />}</Field>
        </>
      )}
      <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Contoh: Sudah disetujui ahli hukum" className={FIELD_INPUT} />}</Field>
    </>
  );
}
