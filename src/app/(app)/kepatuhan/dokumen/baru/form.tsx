"use client";
// Catat Dokumen Cabang (N07). A refusal keeps the typed values and the chosen file (the form stops React's reset; the dates are state).
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../../components/templates/form-page";
import { Button } from "../../../../../components/ui/button";
import { Field } from "../../../../../components/ui/field";
import { FileInput } from "../../../../../components/ui/file-input";
import { FormDatePicker } from "../../../../../components/ui/form-date";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import { Key } from "../../../../../components/ui/form-key";
import { isOpenKind, type PaperKind, PAPERS } from "../../../../../modules/compliance/paper-kinds";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { type PaperState, recordPaperAction } from "../actions";
import { olderNote } from "../wording";

export function PaperForm({ branch, kind, before, ctx }: { branch: { id: string; name: string }; kind: PaperKind; before?: { issuer: string; documentDate: string; title: string | null; private: boolean }; ctx: RenderedContext }) {
  const [state, action] = useActionState<PaperState, FormData>(recordPaperAction, {});
  const [date, setDate] = useState("");
  const [until, setUntil] = useState("");
  const paper = PAPERS[kind];
  if (state.ok) {
    return (
      <div className="grid min-w-0 gap-4">
        <FormNotice answer={state} />
        <div><Button asChild><Link href="/kepatuhan/dokumen" className="no-underline">Lihat Dokumen Cabang</Link></Button></div>
      </div>
    );
  }
  return (
    <form action={action} onReset={(e) => e.preventDefault()} aria-label={`Catat ${paper.label}`} className="min-w-0">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <input type="hidden" name="branch" value={branch.id} />
      <input type="hidden" name="kind" value={kind} />
      <FormSection title={paper.label} description={paper.about}
        foot={
          <div className="grid min-w-0 gap-3">
            <FormNotice answer={state} />
            <FormFoot note={before ? "Dokumen lama tetap tersimpan." : undefined}>
              <Button asChild variant="outline"><Link href="/kepatuhan/dokumen" className="no-underline">Batal</Link></Button>
              <SubmitButton>Simpan Dokumen</SubmitButton>
            </FormFoot>
          </div>
        }>
        {isOpenKind(kind) && (
          <Field label="Nama dokumen" help={before ? "Namanya tetap, supaya menggantikan dokumen yang lama." : undefined}>
            {(c) => <input {...c} className={FIELD_INPUT} name="title" defaultValue={before?.title ?? undefined} readOnly={Boolean(before)} required minLength={2} maxLength={120} placeholder={paper.nameHint} autoComplete="off" />}
          </Field>
        )}
        {kind === "perjanjian" && (
          <FormRow label="Siapa yang boleh melihat" help="Untuk kontrak staf. Tanpa tanda ini, Auditor dan Penanggung Jawab Klinik cabang juga melihatnya.">
            <label className="flex min-h-[var(--target)] items-center gap-2 text-sm"><input type="checkbox" name="private" value="1" defaultChecked={before?.private} className="size-4 accent-primary" />Hanya Owner dan Admin Pusat</label>
          </FormRow>
        )}
        <Field label="Berkas" help="PDF, PNG atau JPEG, paling besar 5 MB.">{(c) => <FileInput {...c} name="file" accept="application/pdf,image/png,image/jpeg" required />}</Field>
        <Field label={paper.issuer}>{(c) => <input {...c} className={FIELD_INPUT} name="issuer" defaultValue={before?.issuer} required minLength={2} maxLength={120} placeholder="Tulis namanya seperti di dokumen" autoComplete="off" />}</Field>
        <Field label="Nomor dokumen" optional>{(c) => <input {...c} className={FIELD_INPUT} name="number" minLength={2} maxLength={80} placeholder="Salin dari dokumennya" autoComplete="off" />}</Field>
        <Field label="Tanggal dokumen" help={olderNote(before?.documentDate, date) ?? undefined}>{(c) => <FormDatePicker {...c} name="document_date" value={date} onValueChange={setDate} required />}</Field>
        <Field label="Berlaku sampai" optional={!paper.needsDate} help={paper.dateHelp}>{(c) => <FormDatePicker {...c} name="valid_until" value={until} onValueChange={setUntil} required={paper.needsDate} />}</Field>
        <Field label="Catatan" optional>{(c) => <textarea {...c} className={FIELD_TEXTAREA} name="note" rows={2} maxLength={300} placeholder="Contoh: Dokumen asli di map izin klinik" />}</Field>
      </FormSection>
    </form>
  );
}
