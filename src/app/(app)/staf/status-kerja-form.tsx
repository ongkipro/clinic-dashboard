"use client";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { SubmitButton } from "../../../components/ui/submit-button";
import { EMPLOYMENT } from "../../../modules/commission/kinds";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type EmploymentState, setEmploymentAction } from "./status-kerja-actions";

const Key = () => { const [k] = useState(() => crypto.randomUUID()); return <input type="hidden" name="key" value={k} />; };

export function EmploymentForm({ staffId, today, ctx }: { staffId: string; today: string; ctx: RenderedContext }) {
  const [s, act, pending] = useActionState<EmploymentState, FormData>(setEmploymentAction, {});
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label="Status kerja" className="grid min-w-0 gap-3 border-t border-border pt-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="staff_id" value={staffId} />
      <Field label="Status kerja" help="Bukan pegawai: mitra atau dokter tamu yang dibayar per jasa.">{(c) => (
        <FormSelect {...c} name="status" defaultValue={s.values?.status ?? ""}>
          <option value="">Pilih status</option>
          {Object.entries(EMPLOYMENT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </FormSelect>
      )}</Field>
      <Field label="Berlaku sejak">{(c) => <FormDatePicker {...c} name="from" defaultValue={s.values?.from ?? today} />}</Field>
      <FormNotice answer={s} />
      <SubmitButton variant="outline" aria-disabled={pending} pendingLabel="Menyimpan…" className="justify-self-start">Simpan Status</SubmitButton>
    </form>
  );
}
