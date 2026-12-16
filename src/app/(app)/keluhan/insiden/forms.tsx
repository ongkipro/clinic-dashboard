"use client";
// Insiden forms (UX-28 ▸ Insiden; T-068): Catat Insiden and the facility head's steps. Every write form posts its
// rendered context (HYG-009 B2-1) and a fresh idempotency key (remounted after every answer: n).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { PatientOption } from "../../../../modules/safety/safety";
import { type IncidentFormState, reportAction, stepAction } from "./actions";
import { CLASS_LABEL } from "./labels";
import { FormSelect, FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { FormDatePicker, FormDateTimePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";

const input = FIELD_INPUT;
const area = `${FIELD_TEXTAREA} min-h-[96px]`;
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
function Sheet({ label, prominent, children }: { label: string; prominent?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!open) return <Button type="button" variant={prominent ? "default" : "secondary"} onClick={() => setOpen(true)} className="justify-self-start">{label}</Button>;
  return (
    <section aria-label={label} className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h2 className="m-0 text-base font-semibold text-foreground">{label}</h2>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Tutup</Button>
      </div>
      {children}
    </section>
  );
}
const nowLocal = () => {
  const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};

export function ReportForm({ ctx, branch, patients }: { ctx: RenderedContext; branch: string; patients: PatientOption[] }) {
  const [s, act, pending] = useActionState<IncidentFormState, FormData>(reportAction, {});
  const [now] = useState(nowLocal);
  const [offset] = useState(() => String(new Date().getTimezoneOffset()));
  return (
    <Sheet label="Catat Insiden" prominent>
      <form action={act} key={`r${s.n ?? 0}`} aria-label="Catat insiden" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="branch" value={branch} /><input type="hidden" name="tz_offset" value={offset} />
        <div className={grid2}>
          <Field label="Jenis insiden">{(fc) => (
            <FormSelect {...fc} name="classification" required defaultValue="">
              <option value="" disabled>Pilih jenis</option>
              {Object.entries(CLASS_LABEL).map(([k, v]) => <option key={k} value={k}>{`${v.short} — ${v.long}`}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Waktu kejadian">{(c) => <FormDateTimePicker {...c} name="occurred_at" required defaultValue={now} max={now} />}</Field>
        </div>
        {patients.length > 0 && (
          <Field label="Pasien (opsional)" help="Kunjungan 7 hari terakhir di cabang ini. Kosongkan untuk KPC.">{(c) => (
            <FormCombobox {...c} name="patient_visit" defaultValue="" searchPlaceholder="Cari pasien…">
              <option value="">Tanpa pasien</option>
              {patients.map((x) => <option key={x.visit_id} value={`${x.patient_id}:${x.visit_id}`}>{`${x.name} · ${x.mrn}`}</option>)}
            </FormCombobox>
          )}</Field>
        )}
        <Field label="Ringkasan kejadian">{(c) => <textarea {...c} name="summary" required minLength={3} maxLength={1000} placeholder="Tulis ringkasan kejadian insiden" className={area} />}</Field>
        <Field label="Tindakan segera">{(c) => <textarea {...c} name="immediate_response" required minLength={3} maxLength={1000} placeholder="Tulis tindakan segera yang dilakukan" className={area} />}</Field>
        <FormNotice answer={s} />
        <Button type="submit" disabled={pending} className="justify-self-start">Simpan Laporan</Button>
      </form>
    </Sheet>
  );
}

function Step({ ctx, incident, step, label, prominent, children }: { ctx: RenderedContext; incident: string; step: string; label: string; prominent?: boolean; children?: React.ReactNode }) {
  const [s, act, pending] = useActionState<IncidentFormState, FormData>(stepAction, {});
  const body = (
    <form action={act} key={`${step}${s.n ?? 0}`} aria-label={label} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="incident" value={incident} /><input type="hidden" name="step" value={step} />
      {children}
      <FormNotice answer={s} />
      <Button type="submit" disabled={pending} variant={prominent || children ? "default" : "secondary"} className="justify-self-start">{children ? "Simpan" : label}</Button>
    </form>
  );
  return children ? <Sheet label={label} prominent={prominent}>{body}</Sheet> : body;
}

export function TakeForm({ ctx, incident }: { ctx: RenderedContext; incident: string }) {
  return <Step ctx={ctx} incident={incident} step="take" label="Tangani" prominent />;
}
export function InvestigateForm({ ctx, incident }: { ctx: RenderedContext; incident: string }) {
  return (
    <Step ctx={ctx} incident={incident} step="investigate" label="Catat Investigasi" prominent>
      <Field label="Hasil investigasi">{(c) => <textarea {...c} name="investigation" required minLength={3} maxLength={2000} placeholder="Tulis hasil investigasi" className={area} />}</Field>
      <Field label="Akar masalah">{(c) => <textarea {...c} name="root_cause" required minLength={3} maxLength={1000} placeholder="Tulis akar masalah" className={area} />}</Field>
    </Step>
  );
}
export function DetermineForm({ ctx, incident }: { ctx: RenderedContext; incident: string }) {
  return (
    <Step ctx={ctx} incident={incident} step="determine" label="Keputusan Pelaporan">
      <Field label="Perlu dilaporkan ke pihak luar?" help="Penerima dan batas waktu diisi sesuai ketentuan yang sudah diverifikasi klinik.">{(c) => (
        <FormSelect {...c} name="report_required" required defaultValue="">
          <option value="" disabled>Pilih</option>
          <option value="yes">Ya</option>
          <option value="no">Tidak</option>
        </FormSelect>
      )}</Field>
      <div className={grid2}>
        <Field label="Penerima laporan (jika ya)">{(c) => <input {...c} name="recipient" maxLength={200} placeholder="Contoh: Dinas Kesehatan / Komite Keselamatan" className={input} />}</Field>
        <Field label="Batas waktu (jika ya)">{(c) => <FormDatePicker {...c} name="due_on"  />}</Field>
      </div>
    </Step>
  );
}
export function SubmitForm({ ctx, incident }: { ctx: RenderedContext; incident: string }) {
  return (
    <Step ctx={ctx} incident={incident} step="submit" label="Catat Bukti Kirim">
      <Field label="Nomor atau bukti kirim">{(c) => <input {...c} name="reference" required maxLength={120} placeholder="Contoh: BUKTI-2026-001" className={input} />}</Field>
    </Step>
  );
}
export function CloseForm({ ctx, incident }: { ctx: RenderedContext; incident: string }) {
  return (
    <Step ctx={ctx} incident={incident} step="close" label="Tutup Insiden">
      <Field label="Tindakan korektif">{(fc) => <textarea {...fc} name="corrective_action" required minLength={3} maxLength={1000} placeholder="Tulis tindakan korektif dan pencegahan" className={area} />}</Field>
    </Step>
  );
}
