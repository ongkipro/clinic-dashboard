"use client";
// Laporan ke luar (0227, CLINICAL-29): one line per outside party with its date, its number and, for a medicine or filler, its batch. The clinic
// sends the report itself; here it records that it did. A missing number is a reminder and never holds the closing.
import { Plus } from "lucide-react";
import { useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { ReportLine } from "../../../../modules/safety/safety";
import { useSaid, useTyped } from "../typed";
import { declineAction, type IncidentFormState, lineAction } from "./actions";
import { CHANNEL } from "./labels";

type Typed = (name: string, first?: string) => string;
const batched = new Set(["bpom_obat", "bpom_kosmetik", "kemenkes_alat"]);

// The party, its name as written on the report and the batch of the product. Choosing a party writes its usual name.
export function ReportTo({ typed }: { typed: Typed }) {
  const [channel, setChannel] = useState(typed("channel"));
  const [recipient, setRecipient] = useState(typed("recipient"));
  const pick = (v: string) => {
    if (!recipient || recipient === CHANNEL[channel]?.recipient) setRecipient(CHANNEL[v]?.recipient ?? "");
    setChannel(v);
  };
  return (
    <>
      <Field label="Dilaporkan ke">{(c) => (
        <FormSelect {...c} name="channel" required value={channel} onValueChange={pick}>
          <option value="" disabled>Pilih pihak</option>
          {Object.entries(CHANNEL).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </FormSelect>
      )}</Field>
      <Field label="Penerima laporan">{(c) => <input {...c} name="recipient" required minLength={2} maxLength={200} value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="Contoh: Dinas Kesehatan" className={FIELD_INPUT} />}</Field>
      {batched.has(channel) && <Field label="Nomor batch produk (opsional)">{(c) => <input {...c} name="batch_no" maxLength={80} defaultValue={typed("batch_no")} placeholder="Contoh: LD-22" className={FIELD_INPUT} />}</Field>}
    </>
  );
}

type P = { ctx: RenderedContext; incident: string };
function LineSheet({ ctx, incident, line, step, label, buttonLabel, note, icon, children }: P & {
  line?: string; step: string; label: string; buttonLabel?: string; note: string; icon?: React.ReactNode; children: (typed: Typed) => React.ReactNode;
}) {
  // every step but the first takes its own button away
  const said = useSaid(lineAction);
  const { s, act, typed } = useTyped<IncidentFormState>(step === "add" ? lineAction : said);
  return (
    <FormSheet label={label} buttonLabel={buttonLabel} note={note} icon={icon} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={buttonLabel ?? label} className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} /><input type="hidden" name="incident" value={incident} /><input type="hidden" name="step" value={step} />{line && <input type="hidden" name="line" value={line} />}{key}
        {children(typed)}
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
export function AddReportForm(p: P) {
  return (
    <LineSheet {...p} step="add" label="Tambah Laporan ke Luar" icon={<Plus aria-hidden="true" />} note="Aplikasi tidak mengirim laporan. Klinik mengirimnya sendiri lalu mencatatnya di sini.">{(typed) => (
      <>
        <ReportTo typed={typed} />
        <Field label="Batas waktu (opsional)" help="Bila diisi, pengingat muncul saat tanggal ini tiba.">{(c) => <FormDatePicker {...c} name="due_on" defaultValue={typed("due_on")} />}</Field>
      </>
    )}</LineSheet>
  );
}
const Number_ = ({ typed, required }: { typed: Typed; required: boolean }) => (
  <Field label={required ? "Nomor bukti kirim" : "Nomor bukti kirim (opsional)"} help={required ? undefined : "Boleh diisi nanti bila nomornya belum diterima."}>
    {(c) => <input {...c} name="reference" required={required} maxLength={120} defaultValue={typed("reference")} placeholder="Contoh: BUKTI-2026-001" className={FIELD_INPUT} />}
  </Field>
);
export function LineForms({ line, today, ...p }: P & { line: ReportLine; today: string }) {
  if (line.withdrawn_at || line.reference) return null;
  if (line.sent_on) return <LineSheet {...p} line={line.id} step="number" label="Catat Nomor" buttonLabel={`Catat nomor laporan ${line.recipient}`} note={`Laporan ke ${line.recipient}`}>{(typed) => <Number_ typed={typed} required />}</LineSheet>;
  return (
    <span className="flex min-w-0 flex-wrap gap-2">
      <LineSheet {...p} line={line.id} step="send" label="Catat Kirim" buttonLabel={`Catat kirim laporan ${line.recipient}`} note={`Laporan ke ${line.recipient}. Catat setelah klinik mengirimnya.`}>{(typed) => (
        <>
          <Field label="Tanggal kirim">{(c) => <FormDatePicker {...c} name="sent_on" required max={today} defaultValue={typed("sent_on", today)} />}</Field>
          <Number_ typed={typed} required={false} />
        </>
      )}</LineSheet>
      <LineSheet {...p} line={line.id} step="withdraw" label="Batalkan" buttonLabel={`Batalkan laporan ${line.recipient}`} note="Untuk laporan yang ternyata tidak perlu dikirim. Catatannya tetap tersimpan.">{(typed) => (
        <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Tulis alasannya" className={FIELD_INPUT} />}</Field>
      )}</LineSheet>
    </span>
  );
}

// The answer Tidak to "Catat sebagai insiden?" on a MERAH complaint.
export function DeclineForm({ ctx, task }: { ctx: RenderedContext; task: string }) {
  const { s, act, typed } = useTyped<IncidentFormState>(declineAction);
  return (
    <FormSheet label="Tidak, Bukan Insiden" note="Jawaban ini tersimpan bersama nama Anda. Penanganan keluhan tetap berjalan." answer={s}>{(key, fresh) => (
      <form action={act} aria-label="Bukan insiden" className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} /><input type="hidden" name="task" value={task} />{key}
        <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Contoh: Kemerahan wajar menurut dokter" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Jawaban" />
      </form>
    )}</FormSheet>
  );
}
