"use client";
// Ajukan Cuti atau Izin on Jadwal Saya, and Batalkan of an open request (0384).
import { useActionState } from "react";
import { useAnnounce } from "../../../../components/ui/announcer";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { LEAVE_LABEL } from "../../jadwal-staf/labels";
import { ConfirmSubmit } from "../../kasir/confirm";
import { type AjukanState, sendLeaveAction, withdrawLeaveAction } from "./actions";

export function LeaveRequestForm({ ctx, branches, active, today }: { ctx: RenderedContext; branches: { id: string; name: string }[]; active: string | null; today: string }) {
  const [state, action] = useActionState<AjukanState, FormData>(sendLeaveAction, {});
  const v = state.error ? state.values ?? {} : {};
  const several = branches.length > 1;
  return (
    <form action={action} aria-label="Ajukan cuti atau izin" className="@container grid min-w-0 gap-3" key={state.n ?? 0}>
      <ContextFields ctx={ctx} />
      <div className="grid min-w-0 items-start gap-3 @[40rem]:grid-cols-2">
        <Field label="Jenis">
          {(c) => <FormSelect {...c} name="kind" defaultValue={v.kind || "leave"}>{Object.entries(LEAVE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</FormSelect>}
        </Field>
        {several ? (
          <Field label="Cabang">
            {(c) => (
              <FormSelect {...c} name="branch" defaultValue={v.branch || "semua"}>
                <option value="semua">Semua cabang tempat saya bekerja</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </FormSelect>
            )}
          </Field>
        ) : <input type="hidden" name="branch" value={branches[0]?.id ?? active ?? ""} />}
        <Field label="Dari tanggal">{(c) => <FormDatePicker {...c} name="from" min={today} defaultValue={v.from ?? ""} />}</Field>
        <Field label="Sampai tanggal" optional help="Kosongkan bila hanya sehari.">{(c) => <FormDatePicker {...c} name="to" min={today} defaultValue={v.to ?? ""} />}</Field>
      </div>
      <Field label="Catatan untuk manajer" optional help="Cukup singkat. Jangan tulis nama penyakit atau rincian kesehatan.">
        {(c) => <textarea {...c} className={FIELD_TEXTAREA} name="note" rows={2} maxLength={300} defaultValue={v.note ?? ""} placeholder="Contoh: Acara keluarga di luar kota" />}
      </Field>
      <FormNotice answer={state} />
      <div className="flex justify-end"><SubmitButton>Kirim Pengajuan</SubmitButton></div>
    </form>
  );
}

export function WithdrawLeave({ ctx, id, label }: { ctx: RenderedContext; id: string; label: string }) {
  const announce = useAnnounce(); // the row leaves the list with this form
  const [state, action, pending] = useActionState<AjukanState, FormData>(async (p, f) => { const s = await withdrawLeaveAction(p, f); if (s.ok) announce(s.ok); return s; }, {});
  return (
    <form action={action} aria-label={`Batalkan pengajuan ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={id} />
      <ConfirmSubmit key={state.n ?? 0} label="Batalkan" variant="ghost" pending={pending} ariaLabel={`Batalkan pengajuan ${label}`} ask="Batalkan pengajuan ini?" />
      <FormNotice answer={state} />
    </form>
  );
}
