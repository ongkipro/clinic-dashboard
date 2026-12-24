"use client";
// Berkas Pemusnahan (STOCK-18): what happened after the disposal: labels and packaging destroyed, and the waste handler with its hand-over
// number. Saving again corrects it; earlier entries stay.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { stay } from "../../pembelian/forms";
import { disposalNoticeAction, disposalPapersAction, type StockFormState } from "../actions";
import { FormDatePicker } from "../../../../components/ui/form-date";

export function PapersForm({ ctx, disposal, packaging, handler, handoverNo }: { ctx: RenderedContext; disposal: string; packaging: boolean; handler: string | null; handoverNo: string | null }) {
  const [s, act] = useActionState<StockFormState, FormData>(disposalPapersAction, {});
  return (
    <FormSheet label="Isi Berkas" note="Isi setelah limbah diserahkan ke pengolah berizin." answer={s}>{(key, fresh) => (
      <form action={act} onReset={stay} aria-label="Berkas pemusnahan" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="disposal" value={disposal} />
        <label className="flex min-h-[var(--target)] items-center gap-3 text-sm"><input type="checkbox" name="packaging" defaultChecked={packaging} className="size-5 shrink-0" /> Label dan kemasan sudah dirusak</label>
        <Field label="Pengolah limbah berizin" optional>{(c) => <input {...c} name="handler" maxLength={120} defaultValue={s.values?.handler ?? handler ?? ""} placeholder="Contoh: PT Pengolah Limbah" className={FIELD_INPUT} />}</Field>
        <Field label="Nomor serah terima" optional>{(c) => <input {...c} name="handover_no" maxLength={60} defaultValue={s.values?.handover_no ?? handoverNo ?? ""} placeholder="Tulis nomor manifes atau berita acara" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Berkas" />
      </form>
    )}</FormSheet>
  );
}

/** Laporan (P15, 0330): the clinic reports a destruction itself, through its health information system or by letter. Here only what was sent, when and its number. */
export function NoticeForm({ ctx, disposal, value, from, today }: { ctx: RenderedContext; disposal: string; value: { reported_to: string; reported_on: string; report_no: string | null } | null; from: string; today: string }) {
  const [s, act] = useActionState<StockFormState, FormData>(disposalNoticeAction, {});
  return (
    <FormSheet label={value ? "Ubah Laporan" : "Catat Laporan"} note="Catat setelah laporan pemusnahan dikirim. Sistem ini tidak mengirimnya." answer={s}>{(key, fresh) => (
      <form action={act} onReset={stay} aria-label="Laporan pemusnahan" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="disposal" value={disposal} />
        <Field label="Dilaporkan ke">{(c) => <input {...c} name="reported_to" required minLength={3} maxLength={120} defaultValue={s.values?.reported_to ?? value?.reported_to ?? ""} placeholder="Contoh: Dinas Kesehatan Kota Bandung" className={FIELD_INPUT} />}</Field>
        <Field label="Tanggal laporan">{(c) => <FormDatePicker {...c} name="reported_on" required min={from} max={today} defaultValue={s.values?.reported_on ?? value?.reported_on ?? today} />}</Field>
        <Field label="Nomor laporan" optional>{(c) => <input {...c} name="report_no" maxLength={80} defaultValue={s.values?.report_no ?? value?.report_no ?? ""} placeholder="Nomor surat atau tanda terima" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Laporan" />
      </form>
    )}</FormSheet>
  );
}
