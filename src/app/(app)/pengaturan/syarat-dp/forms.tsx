"use client";
import { Printer } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { PaperSheet } from "../../pelimpahan/forms";
import { legalAction } from "./actions";

type Typed = (name: string, first?: string) => string;
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2";
function Who({ typed, today }: { typed: Typed; today: string }) {
  return (
    <div className={grid2}>
      <Field label="Tanggal jawaban">{(c) => <FormDatePicker {...c} name="approved_on" required max={today} defaultValue={typed("approved_on", today)} />}</Field>
      <Field label="Nama advokat">{(c) => <input {...c} name="lawyer" required minLength={3} maxLength={120} defaultValue={typed("lawyer")} placeholder="Nama lengkap advokat" className={FIELD_INPUT} />}</Field>
      <Field label="Nomor surat" optional>{(c) => <input {...c} name="reference" maxLength={120} defaultValue={typed("reference")} placeholder="Contoh: 012/LO/2027" className={FIELD_INPUT} />}</Field>
    </div>
  );
}
export function ApproveForm({ ctx, today, version, highest }: { ctx: RenderedContext; today: string; version: number; highest: string }) {
  return (
    <PaperSheet ctx={ctx} action={legalAction} label="Catat Persetujuan Advokat" prominent save="Simpan Persetujuan" hidden={{ kind: "approved", version: String(version) }}
      note="Catat hanya bila advokat sudah menjawab secara tertulis. Mencatat di sini belum mengaktifkan DP.">{(typed) => (
      <>
        <Who typed={typed} today={today} />
        <div className={grid2}>
          <Field label="Teks yang disetujui">{(c) => (
            <FormSelect {...c} name="forfeits" required defaultValue={typed("forfeits")}>
              <option value="" disabled>Pilih teks</option>
              <option value="0">Tanpa DP hangus</option>
              <option value="1">Dengan DP hangus</option>
            </FormSelect>
          )}</Field>
          <Field label="DP tertinggi yang disetujui (Rp)" help="Layanan dengan DP di atas angka ini tidak menerima DP.">{(c) => (
            <FormInput {...c} lock="rupiah" name="max_amount" required defaultValue={typed("max_amount", highest)} placeholder="Contoh: 200.000" className="tabular-nums" />
          )}</Field>
        </div>
      </>
    )}</PaperSheet>
  );
}
export function WithdrawForm({ ctx, today }: { ctx: RenderedContext; today: string }) {
  return (
    <PaperSheet ctx={ctx} action={legalAction} label="Catat Penarikan" save="Simpan Penarikan" hidden={{ kind: "withdrawn" }}
      note="Pakai bila advokat menarik jawabannya. DP yang sudah diterima tetap memakai syarat saat itu.">{(typed) => <Who typed={typed} today={today} />}</PaperSheet>
  );
}
// The app shell stays off the paper, as on Tutup Kasir (kasir/tutup/print.tsx).
const PRINT_CSS = `@media print {
  [data-slot="sidebar-container"], [data-slot="shell-header"], nav, [data-print-hide] { display: none !important; }
  [data-collapsed] { display: block !important; background: white !important; }
  #konten { padding: 0 !important; }
}`;
export function PrintDrafts() {
  return (
    <>
      <style>{PRINT_CSS}</style>
      <Button type="button" variant="outline" className="print:hidden" onClick={() => window.print()}><Printer aria-hidden="true" />Cetak untuk Advokat</Button>
    </>
  );
}
