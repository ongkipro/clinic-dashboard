"use client";
// Insiden forms (UX-28 ▸ Insiden; T-068): Catat Insiden on its own page and the facility head's steps, the short ones in the shared sheet.
// Every write form posts its rendered context (HYG-009 B2-1) and an idempotency key that a new answer (n) replaces; what was typed
// survives a refusal (../typed.ts).
import { CircleCheck, ClipboardCheck, SearchCheck, UserCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormDateTimePicker } from "../../../../components/ui/form-time";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect, FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { IncidentPrefill } from "../../../../modules/safety/registers";
import type { PatientOption } from "../../../../modules/safety/safety";
import { useSaid, useTyped } from "../typed";
import { type IncidentFormState, reportAction, stepAction } from "./actions";
import { ReportTo } from "./report-forms";
import { CLASS_LABEL } from "./labels";

// now: the clinic's time when the page was read, "YYYY-MM-DDTHH:MM" in WIB, as the picker shows and the action reads it.
// from: what a stopped treatment or a complaint fills in (0227); every field stays open to change, and nothing is sent before Simpan Laporan.
type From = IncidentPrefill & { source: { executionId: string } | { complaintId: string } };
export function ReportForm({ ctx, branch, patients, now, from }: { ctx: RenderedContext; branch: string; patients: PatientOption[]; now: string; from?: From | null }) {
  const { s, act, typed } = useTyped<IncidentFormState>(reportAction);
  const chosen = from ? `${from.patient_id}:${from.visit_id ?? ""}` : "";
  const people = from && !patients.some((x) => `${x.patient_id}:${x.visit_id}` === chosen) ? [{ patient_id: from.patient_id, visit_id: from.visit_id ?? "", name: from.name, mrn: from.mrn }, ...patients] : patients;
  const told = from ? [from.treatment && `Tindakan ${from.treatment} dihentikan.`, from.text].filter(Boolean).join(" ").slice(0, 1000) : "";
  // Next keeps a left page mounted with its answer: without this the page would show the last report instead of an empty form for ever.
  const [seen, setSeen] = useState(s);
  if (s.id && s !== seen) {
    return (
      <div className="grid min-w-0 gap-3">
        <FormNotice answer={s} />
        <div className="flex min-w-0 flex-wrap gap-2">
          <Button asChild><Link href={`/keluhan/insiden/${s.id}`}>Lihat Insiden</Link></Button>
          <Button type="button" variant="outline" onClick={() => setSeen(s)}>Catat Insiden Lain</Button>
        </div>
      </div>
    );
  }
  return (
    <form action={act} aria-label="Catat insiden" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="branch" value={branch} />
      {from && <><input type="hidden" name="source_patient" value={chosen} />{"executionId" in from.source ? <input type="hidden" name="execution" value={from.source.executionId} /> : <input type="hidden" name="complaint" value={from.source.complaintId} />}</>}
      <FormSection title="Kejadian" description="Laporan dibaca Penanggung Jawab Klinik, Owner, dan Auditor. Apoteker ikut membaca bila obat, kosmetik, atau alat dilaporkan ke instansi luar.">
        <Field label="Jenis insiden">{(c) => (
          <FormSelect {...c} name="classification" required defaultValue={typed("classification")}>
            <option value="" disabled>Pilih jenis</option>
            {Object.entries(CLASS_LABEL).map(([k, v]) => <option key={k} value={k}>{`${k === "sentinel" ? v.long : `${v.long} (${v.short})`}: ${v.help}`}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Waktu kejadian">{(c) => <FormDateTimePicker {...c} name="occurred_at" required defaultValue={typed("occurred_at", from?.at ?? now)} max={`${now.slice(0, 10)}T23:59`} />}</Field>
        {people.length > 0 && (
          <Field label="Pasien (opsional)" help="Daftar ini memuat kunjungan 7 hari terakhir di cabang ini. Untuk Kondisi Potensial Cedera, pilih Tanpa pasien.">{(c) => (
            <FormCombobox {...c} name="patient_visit" defaultValue={typed("patient_visit", chosen)} searchPlaceholder="Cari pasien…">
              <option value="">Tanpa pasien</option>
              {people.map((x) => <option key={`${x.patient_id}:${x.visit_id}`} value={`${x.patient_id}:${x.visit_id}`}>{`${x.name} · ${x.mrn}`}</option>)}
            </FormCombobox>
          )}</Field>
        )}
        <Field label="Ringkasan kejadian">{(c) => <textarea {...c} name="summary" required minLength={3} maxLength={1000} defaultValue={typed("summary", told)} placeholder="Tulis apa yang terjadi" className={FIELD_TEXTAREA} />}</Field>
        <Field label="Tindakan segera">{(c) => <textarea {...c} name="immediate_response" required minLength={3} maxLength={1000} defaultValue={typed("immediate_response")} placeholder="Tulis apa yang langsung dilakukan" className={FIELD_TEXTAREA} />}</Field>
      </FormSection>
      {s.error && <FormNotice answer={s} />}
      <FormFoot>
        <Button asChild variant="ghost"><Link href="/keluhan/insiden">Batal</Link></Button>
        <SubmitButton>Simpan Laporan</SubmitButton>
      </FormFoot>
    </form>
  );
}

const Hidden = ({ ctx, incident, step }: { ctx: RenderedContext; incident: string; step: string }) => (
  <><ContextFields ctx={ctx} /><input type="hidden" name="incident" value={incident} /><input type="hidden" name="step" value={step} /></>
);
export function TakeForm({ ctx, incident }: { ctx: RenderedContext; incident: string }) {
  const { s, act } = useTyped<IncidentFormState>(useSaid(stepAction));
  return (
    <form action={act} aria-label="Tangani" className="grid min-w-0 gap-2">
      <Hidden ctx={ctx} incident={incident} step="take" /><Key key={s.n ?? 0} />
      <FormNotice answer={s} />
      <SubmitButton><UserCheck aria-hidden="true" />Tangani</SubmitButton>
    </form>
  );
}

type Typed = (name: string, first?: string) => string;
function Step({ ctx, incident, step, label, note, icon, prominent, children }: {
  ctx: RenderedContext; incident: string; step: string; label: string; note: string; icon: React.ReactNode; prominent?: boolean; children: (typed: Typed) => React.ReactNode;
}) {
  const { s, act, typed } = useTyped<IncidentFormState>(useSaid(stepAction));
  return (
    <FormSheet label={label} note={note} icon={icon} prominent={prominent} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={label} className="grid min-w-0 gap-4">
        <Hidden ctx={ctx} incident={incident} step={step} />{key}
        {children(typed)}
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
type P = { ctx: RenderedContext; incident: string };
// needsReviewer: the officer examined or treated this patient, so another doctor reviews with them (CLINICAL-28).
export function InvestigateForm({ needsReviewer, ...p }: P & { needsReviewer?: boolean }) {
  return (
    <Step {...p} step="investigate" label="Catat Investigasi" icon={<SearchCheck aria-hidden="true" />} note="Catatan ini hanya dibaca Penanggung Jawab Klinik, Owner dan Auditor." prominent>{(typed) => (
      <>
        <Field label="Hasil investigasi">{(c) => <textarea {...c} name="investigation" required minLength={3} maxLength={2000} defaultValue={typed("investigation")} placeholder="Tulis hasil investigasi" className={FIELD_TEXTAREA} />}</Field>
        <Field label="Akar masalah">{(c) => <textarea {...c} name="root_cause" required minLength={3} maxLength={1000} defaultValue={typed("root_cause")} placeholder="Tulis akar masalah" className={FIELD_TEXTAREA} />}</Field>
        <Field label={needsReviewer ? "Dokter lain yang ikut meninjau" : "Dokter lain yang ikut meninjau (opsional)"} help={needsReviewer ? "Wajib diisi karena Anda ikut menangani pasien ini. Boleh dokter dari luar klinik." : undefined}>
          {(c) => <input {...c} name="reviewer" required={needsReviewer} minLength={3} maxLength={120} defaultValue={typed("reviewer")} placeholder="Tulis nama dokter" className={FIELD_INPUT} />}
        </Field>
      </>
    )}</Step>
  );
}
export function DetermineForm({ prominent, ...p }: P & { prominent: boolean }) {
  return (
    <Step {...p} step="determine" label="Keputusan Pelaporan" icon={<ClipboardCheck aria-hidden="true" />} note="Penerima dan batas waktu diisi sesuai ketentuan yang sudah diperiksa klinik." prominent={prominent}>
      {(typed) => <DetermineFields typed={typed} />}
    </Step>
  );
}
// Its own state, so a new opening starts from what was last sent.
function DetermineFields({ typed }: { typed: Typed }) {
  const [report, setReport] = useState(typed("report_required"));
  return (
    <>
      <Field label="Perlu dilaporkan ke pihak luar?">{(c) => (
        <FormSelect {...c} name="report_required" required value={report} onValueChange={setReport}>
          <option value="" disabled>Pilih</option>
          <option value="yes">Ya</option>
          <option value="no">Tidak</option>
        </FormSelect>
      )}</Field>
      {report === "yes" && (
        <>
          <ReportTo typed={typed} />
          <Field label="Batas waktu">{(c) => <FormDatePicker {...c} name="due_on" required defaultValue={typed("due_on")} />}</Field>
        </>
      )}
    </>
  );
}
export function CloseForm(p: P) {
  return (
    <Step {...p} step="close" label="Tutup Insiden" icon={<CircleCheck aria-hidden="true" />} note="Insiden yang sudah ditutup tidak dapat diubah lagi." prominent>{(typed) => (
      <Field label="Tindakan korektif">{(c) => <textarea {...c} name="corrective_action" required minLength={3} maxLength={1000} defaultValue={typed("corrective_action")} placeholder="Tulis tindakan korektif dan pencegahan" className={FIELD_TEXTAREA} />}</Field>
    )}</Step>
  );
}
