"use client";
// Pelimpahan Tindakan forms (0231), each in the shared sheet; what was typed survives a refusal (keluhan/typed.ts).
import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormDateRangePicker } from "../../../components/ui/form-date-range";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { CATEGORY_LABEL } from "../../../modules/catalog/service/labels";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Delegation, DelegationOverview } from "../../../modules/safety/delegation";
import { useTyped } from "../keluhan/typed";
import { confirmAction, delegationAction, holdAction, revokeAction } from "./actions";
import type { PaperState } from "./run";

const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2";
type Typed = (name: string, first?: string) => string;
type Act = (p: PaperState, f: FormData) => Promise<PaperState>;

/** One sheet with one form: context, key, the fields, the answer and the buttons. Also used by Surat Kompetensi and the device line. */
export function PaperSheet({ ctx, action, label, name, note, save = "Simpan", prominent, menu, hidden = {}, children }: {
  ctx: RenderedContext; action: Act; label: string; name?: string; note: string; save?: string; prominent?: boolean; /** behind the "..." of a row (form-sheet.tsx) */ menu?: string; hidden?: Record<string, string>; children: (typed: Typed) => React.ReactNode;
}) {
  const { s, act, typed } = useTyped<PaperState>(action);
  return (
    <FormSheet label={label} buttonLabel={name} note={note} icon={prominent && <Plus aria-hidden="true" />} prominent={prominent} menu={menu} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={name ?? label} className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} />{key}
        {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        {children(typed)}
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save={save} />
      </form>
    )}</FormSheet>
  );
}

/** The next letter for a delegation that ends: the same sheet with staff, kind and doctor filled in; the old letter stays as it is. */
export function RenewForm({ ctx, o, x, name }: { ctx: RenderedContext; o: DelegationOverview; x: Delegation; name: string }) {
  const doctor = o.doctors.find((d) => d.name === x.doctor_name)?.id;
  return (
    <PaperSheet ctx={ctx} action={delegationAction} label="Perpanjang" name={`Perpanjang pelimpahan ${name}`} note="Catat setelah dokter menandatangani surat yang baru. Surat lama tetap tersimpan.">
      {(typed) => <DelegationFields o={o} typed={(n, first) => typed(n, n === "staff" ? x.staff_id : n === "category" ? x.category : n === "doctor" ? doctor ?? first : first)} />}
    </PaperSheet>
  );
}
export function DelegationForm({ ctx, o }: { ctx: RenderedContext; o: DelegationOverview }) {
  return (
    <PaperSheet ctx={ctx} action={delegationAction} label="Catat Pelimpahan" prominent note="Catat setelah dokter menandatangani suratnya. Surat yang salah dicabut lalu dicatat lagi.">
      {(typed) => <DelegationFields o={o} typed={typed} />}
    </PaperSheet>
  );
}
function DelegationFields({ o, typed }: { o: DelegationOverview; typed: Typed }) {
  const people = o.staff.filter((s) => s.categories.length > 0);
  const [staff, setStaff] = useState(typed("staff", people.length === 1 ? people[0].id : ""));
  const categories = people.find((s) => s.id === staff)?.categories ?? [];
  return (
    <>
      <div className={grid2}>
        <Field label="Perawat atau terapis">{(c) => (
          <FormSelect {...c} name="staff" required value={staff} onValueChange={setStaff}>
            <option value="" disabled>Pilih staf</option>
            {people.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Jenis tindakan" help="Hanya jenis yang boleh dilimpahkan ke staf ini.">{(c) => (
          <FormSelect {...c} key={staff} name="category" required defaultValue={typed("category")}>
            <option value="" disabled>{staff ? "Pilih jenis" : "Pilih staf dulu"}</option>
            {categories.map((k) => <option key={k} value={k}>{CATEGORY_LABEL[k]}</option>)}
          </FormSelect>
        )}</Field>
        {o.role === "facility_head" && (
          <Field label="Dokter yang menandatangani">{(c) => (
            <FormSelect {...c} name="doctor" required defaultValue={typed("doctor", o.doctors.length === 1 ? o.doctors[0].id : "")}>
              <option value="" disabled>Pilih dokter</option>
              {o.doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </FormSelect>
          )}</Field>
        )}
        <Field label="Masa berlaku" help="Paling lama satu tahun.">{(c) => <FormDateRangePicker {...c} typed fromName="valid_from" toName="valid_until" required minEnd={o.today} defaultFrom={typed("valid_from", o.today)} defaultTo={typed("valid_until")} />}</Field>
      </div>
      <Field label="Nomor atau tempat menyimpan surat">{(c) => <input {...c} name="paper_ref" required minLength={2} maxLength={200} defaultValue={typed("paper_ref")} placeholder="Contoh: Map perawat, lembar 3" className={FIELD_INPUT} />}</Field>
    </>
  );
}

export function RevokeForm({ ctx, id, name }: { ctx: RenderedContext; id: string; name: string }) {
  return (
    <PaperSheet ctx={ctx} action={revokeAction} label="Cabut" name={`Cabut pelimpahan ${name}`} save="Cabut Pelimpahan" note={`Pelimpahan ${name} berhenti berlaku sekarang. Catatannya tetap tersimpan.`} hidden={{ delegation: id }}>{(typed) => (
      <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Contoh: Perawat pindah cabang" className={FIELD_INPUT} />}</Field>
    )}</PaperSheet>
  );
}

export function HoldForm({ ctx, today, from }: { ctx: RenderedContext; today: string; from: string | null }) {
  return (
    <PaperSheet ctx={ctx} action={holdAction} label="Ubah Aturan" name="Ubah aturan pelimpahan" note="Tindakan yang sudah dimulai tidak berubah.">{(typed) => <HoldFields typed={typed} today={today} from={from} />}</PaperSheet>
  );
}
function HoldFields({ typed, today, from }: { typed: Typed; today: string; from: string | null }) {
  const [mode, setMode] = useState(typed("mode", from ? "hold" : "warn"));
  return (
    <>
      <Field label="Bila surat pelimpahan tidak ada atau sudah habis">{(c) => (
        <FormSelect {...c} name="mode" required value={mode} onValueChange={setMode}>
          <option value="warn">Beri peringatan, tindakan tetap bisa dimulai</option>
          <option value="hold">Tindakan menunggu sampai suratnya dicatat</option>
        </FormSelect>
      )}</Field>
      {mode === "hold" && <Field label="Berlaku mulai">{(c) => <FormDatePicker {...c} name="from" required min={today} defaultValue={typed("from", from && from > today ? from : today)} />}</Field>}
      <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Contoh: Semua surat sudah lengkap" className={FIELD_INPUT} />}</Field>
    </>
  );
}

/** `facts`: what is confirmed, in the sheet itself, so a press on the wrong row is noticed; `href`: the treatment with its note. */
export function ConfirmForm({ ctx, id, name, facts, href }: { ctx: RenderedContext; id: string; name: string; facts: [string, string][]; href: string }) {
  return (
    <PaperSheet ctx={ctx} action={confirmAction} label="Konfirmasi" name={`Konfirmasi ${name}`} save="Konfirmasi Tindakan" note="Anda menyatakan sudah membaca hasil tindakan ini." hidden={{ execution: id }}>{(typed) => (<>
      <dl className="m-0 grid min-w-0 gap-3 rounded-lg border border-border p-4 text-sm min-[700px]:grid-cols-2">
        {facts.map(([k, v]) => <div key={k} className="grid min-w-0 content-start gap-0.5"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="m-0 font-medium [overflow-wrap:anywhere]">{v}</dd></div>)}
      </dl>
      <Link href={href} prefetch={false} className="inline-flex min-h-[var(--target)] items-center justify-self-start text-sm font-medium text-primary underline-offset-2 hover:underline">Baca catatan tindakan</Link>
      <Field label="Catatan dokter (opsional)">{(c) => <textarea {...c} name="note" maxLength={1000} rows={3} defaultValue={typed("note")} placeholder="Tulis catatan bila perlu" className={FIELD_TEXTAREA} />}</Field>
    </>)}</PaperSheet>
  );
}
