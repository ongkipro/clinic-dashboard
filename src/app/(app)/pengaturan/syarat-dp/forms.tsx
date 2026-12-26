"use client";
import { Printer } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { PaperSheet } from "../../pelimpahan/forms";
import { legalAction } from "./actions";
import { FORFEIT_WARNING } from "./model";

type Typed = (name: string, first?: string) => string;
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2";
function Who({ typed, today }: { typed: Typed; today: string }) {
  return (
    <>
      <Field label="Nama penanggung jawab klinik">{(c) => <input {...c} name="responsible" required minLength={3} maxLength={120} autoComplete="off" defaultValue={typed("responsible")} placeholder="Nama lengkap" className={FIELD_INPUT} />}</Field>
      <Field label="Tanggal">{(c) => <FormDatePicker {...c} name="approved_on" required max={today} defaultValue={typed("approved_on", today)} />}</Field>
    </>
  );
}
/** `forfeits`: the variant by which the clinic keeps the DP; it also asks for the adviser and the warning. `again`: this text is in force already. */
export function ActivateForm({ ctx, today, version, highest, forfeits = false, again = false }: { ctx: RenderedContext; today: string; version: number; highest: string; forfeits?: boolean; again?: boolean }) {
  return (
    <PaperSheet ctx={ctx} action={legalAction} label={again ? "Ubah Batas DP" : forfeits ? "Aktifkan dengan DP Hangus" : "Aktifkan Teks Ini"} prominent={!forfeits && !again} save={again ? "Simpan" : "Aktifkan"}
      hidden={{ kind: "approved", version: String(version), forfeits: forfeits ? "1" : "0" }}
      note="Berlaku untuk booking dan DP setelah ini. DP yang sudah diterima tetap memakai teks saat itu.">{(typed) => (
      <>
        {forfeits && <p className="m-0 text-sm leading-relaxed">{FORFEIT_WARNING}</p>}
        <div className={grid2}>
          <Who typed={typed} today={today} />
          <Field label="DP tertinggi (Rp)" help="Layanan dengan DP di atas angka ini tidak menerima DP.">{(c) => (
            <FormInput {...c} lock="rupiah" name="max_amount" required defaultValue={typed("max_amount", highest)} placeholder="Contoh: 200.000" className="tabular-nums" />
          )}</Field>
          {forfeits && (
            <>
              <Field label="Penasihat hukum yang menyetujui">{(c) => <input {...c} name="lawyer" required minLength={3} maxLength={120} defaultValue={typed("lawyer")} placeholder="Nama lengkap" className={FIELD_INPUT} />}</Field>
              <Field label="Nomor surat" optional>{(c) => <input {...c} name="reference" maxLength={120} defaultValue={typed("reference")} placeholder="Contoh: 012/LO/2027" className={FIELD_INPUT} />}</Field>
            </>
          )}
        </div>
        {forfeits && (
          <label className="flex min-h-[var(--target)] cursor-pointer items-start gap-2 py-1 text-sm">
            <input type="checkbox" name="warned" value="ya" required defaultChecked={typed("warned") === "ya"} className="mt-0.5 size-4 shrink-0 accent-primary" />
            <span>Peringatan di atas sudah dibaca, dan persetujuan tertulisnya disimpan klinik.</span>
          </label>
        )}
      </>
    )}</PaperSheet>
  );
}
export function WithdrawForm({ ctx, today }: { ctx: RenderedContext; today: string }) {
  return (
    <PaperSheet ctx={ctx} action={legalAction} label="Nonaktifkan" name="Nonaktifkan teks DP" save="Nonaktifkan" hidden={{ kind: "withdrawn" }}
      note="DP tidak diminta lagi. DP yang sudah diterima tetap memakai teks saat itu.">{(typed) => <div className={grid2}><Who typed={typed} today={today} /></div>}</PaperSheet>
  );
}
// The app shell stays off the paper, as on Tutup Kasir (kasir/tutup/print.tsx).
const PRINT_CSS = `@media print {
  [data-slot="sidebar-container"], [data-slot="shell-header"], nav, [data-print-hide] { display: none !important; }
  [data-collapsed] { display: block !important; background: white !important; }
  #konten { padding: 0 !important; }
}`;
export function PrintTexts() {
  return (
    <>
      <style>{PRINT_CSS}</style>
      <Button type="button" variant="outline" className="print:hidden" onClick={() => window.print()}><Printer aria-hidden="true" />Cetak</Button>
    </>
  );
}
