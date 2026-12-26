"use client";
// Catat Faktur (N09): the receipts on the invoice, what the invoice asks for each of them, the difference against the receipts before it is
// saved, and its photo or PDF. A different amount posts the difference to purchase price variance.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { FileInput } from "../../../../components/ui/file-input";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type BuyFormState, invoiceAction, invoicePaperAction } from "../actions";
import { BranchField, FORM, FormEnd, stay } from "../form-parts";
import { rp } from "../labels";
import { InvoiceTaxSection, type TaxTyped } from "./tax-forms";
import { invoiceTotals, unreadable } from "./totals";
import { typedAmount } from "../../../../lib/form";

const ALL = "semua";
const FILES = "application/pdf,image/png,image/jpeg";
export function InvoiceForm({ ctx, branch, suppliers, uninvoiced, today, q, supplier = "", off: unticked = [] }: { ctx: RenderedContext; branch: string | null; suppliers: { id: string; name: string }[];
  uninvoiced: { receipt_id: string; supplier_id: string; label: string; grni: number; /** the delivery it came with */ note: string; title: string }[]; today: string; q: string; supplier?: string; off?: string[] }) {
  const [s, act] = useActionState<BuyFormState, FormData>(invoiceAction, {});
  const [sup, setSup] = useState(supplier); // from the PO whose goods came: its supplier is chosen
  const [date, setDate] = useState(today);
  const [due, setDue] = useState("");
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set(unticked));
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  // Several deliveries wait: the one on the invoice is chosen first and its goods follow (AU-goods-13); an invoice for more than one takes "Semua".
  const [note, setNote] = useState(unticked.length > 0 ? ALL : "");
  const waiting = uninvoiced.filter((u) => u.supplier_id === sup);
  const notes = [...Map.groupBy(waiting, (u) => u.note)];
  const mine = notes.length < 2 || note === ALL ? waiting : waiting.filter((u) => u.note === note);
  const on = mine.filter((u) => !off.has(u.receipt_id));
  const [tax, setTax] = useState<TaxTyped>({ mode: "", amount: "" });
  const under = tax.mode === "under" ? typedAmount(tax.amount) : 0;
  const t = invoiceTotals(on, amounts, under);
  const err = s.fields ?? {};
  return (
    <form action={act} onReset={stay} aria-label="Catat faktur" className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><BranchField branch={branch} />
      <FormColumns side={
        <FormSection title="Cocokkan dengan penerimaan" stacked>
        {on.length === 0 ? <p className={FIELD_HINT}>Pilih pemasok dan barangnya dulu.</p> : unreadable(on, amounts, tax.mode === "under" ? tax.amount : "") ? <p role="status" className={FIELD_HINT}>Perbaiki dulu nilai yang belum benar. Setelah itu totalnya tampil di sini.</p> : (
          <dl aria-label="Perbandingan faktur" aria-live="polite" className="m-0 grid min-w-0 gap-2 text-sm">
            {([["Nilai penerimaan", rp(t.received)], ...(under > 0 ? [["PPN di bawah harga barang", rp(under)]] : []), ["Total faktur", rp(t.invoice)], ["Selisih harga barang", t.difference === 0 ? "Tidak ada" : `${rp(Math.abs(t.difference))} ${t.difference > 0 ? "lebih mahal" : "lebih murah"} dari penerimaan`]] as const).map(([k, v]) => (
              <div key={k} className="flex min-w-0 flex-wrap justify-between gap-x-4"><dt className="text-muted-foreground">{k}</dt><dd className="m-0 font-medium tabular-nums [overflow-wrap:anywhere]">{v}</dd></div>
            ))}
          </dl>
        )}
        </FormSection>
      }>
      <FormSection title="Isi faktur" description="Salin dari lembar faktur yang diterima.">
        <Field label="Pemasok" error={err.supplier}>{(c) => (
          <FormCombobox {...c} name="supplier" required value={sup} onChange={(e) => { setSup(e.target.value); setNote(""); }} searchPlaceholder="Cari pemasok…">
            <option value="" disabled>Pilih pemasok</option>
            {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormCombobox>
        )}</Field>
        {notes.length > 1 && <Field label="Surat jalan" help="Barangnya mengikuti surat jalan yang dipilih.">{(c) => (
          <FormSelect {...c} key={sup} required value={note} onValueChange={setNote}>
            <option value="" disabled>Pilih surat jalan</option>
            {notes.map(([id, rows]) => <option key={id} value={id}>{`${rows[0].title} (${rows.length} barang)`}</option>)}
            <option value={ALL}>{`Semua, ${notes.length} surat jalan`}</option>
          </FormSelect>
        )}</Field>}
        <Field label="Nomor faktur" error={err.number}>{(c) => <input {...c} name="number" required maxLength={40} placeholder="Contoh: INV-2026-001" className={FIELD_INPUT} />}</Field>
        <Field label="Tanggal faktur" error={err.date}>{(c) => <FormDatePicker {...c} name="date" required value={date} onValueChange={setDate} />}</Field>
        <Field label="Jatuh tempo (opsional)" error={err.due} help="Kosong: sesuai syarat bayar pemasok.">{(c) => <FormDatePicker {...c} name="due" value={due} onValueChange={setDue} />}</Field>
        <Field label="Foto atau PDF faktur (opsional)" error={err.file} help="PDF, PNG, atau JPEG, paling besar 5 MB.">{(c) => <FileInput {...c} name="file" accept={FILES} />}</Field>
      </FormSection>
      <FormSection title="Barang di faktur ini" stacked description={sup && mine.length === 0 ? "Pilih surat jalannya dulu." : sup ? "Hapus centang untuk barang yang ditagih di faktur lain. Ubah nilainya bila faktur menagih lain dari harga saat barang diterima." : "Pilih pemasok untuk melihat penerimaannya."}>
        {mine.length > 0 && (
          <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
            <legend className="sr-only">Penerimaan yang difakturkan</legend>
            {mine.map((u) => {
              const checked = !off.has(u.receipt_id);
              return (
                <div key={u.receipt_id} className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-2 border-t border-border pt-3 first-of-type:border-t-0 first-of-type:pt-0 min-[700px]:grid-cols-[minmax(0,1fr)_16rem] min-[700px]:gap-4">
                  <label className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm">
                    <input type="checkbox" name="receipt" value={u.receipt_id} defaultChecked={checked} className="size-5 shrink-0"
                      onChange={() => setOff((x) => { const y = new Set(x); if (!y.delete(u.receipt_id)) y.add(u.receipt_id); return y; })} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{`${u.label} · ${rp(u.grni)}`}</span>
                  </label>
                  {checked && <Field label={<>Nilai di faktur (Rp)<span className="sr-only">{` untuk ${u.label}`}</span></>} error={err[`amount:${u.receipt_id}`]}>{(c) => (
                    <FormInput {...c} lock="digits" preview="rupiah" name={`amount:${u.receipt_id}`} value={amounts[u.receipt_id] ?? String(u.grni)}
                      onChange={(e) => { const v = e.target.value; setAmounts((x) => ({ ...x, [u.receipt_id]: v })); }} />
                  )}</Field>}
                </div>
              );
            })}
          </fieldset>
        )}
      </FormSection>
      <InvoiceTaxSection typed={tax} onTyped={setTax} err={err} />
      </FormColumns>
      <FormEnd answer={s} back={`/pembelian/utang${q}`}><SubmitButton>Simpan Faktur</SubmitButton></FormEnd>
    </form>
  );
}

export function InvoicePaperForm({ ctx, invoice, count }: { ctx: RenderedContext; invoice: string; count: number }) {
  const [s, act] = useActionState<BuyFormState, FormData>(invoicePaperAction, {});
  return (
    <form action={act} key={count} onReset={stay} aria-label="Tambah berkas faktur" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="invoice" value={invoice} />
      <Field label="Foto atau PDF faktur" error={s.fields?.file} help="PDF, PNG, atau JPEG, paling besar 5 MB.">{(c) => <FileInput {...c} name="file" accept={FILES} />}</Field>
      <FormNotice answer={s} />
      <SubmitButton variant="outline" pendingLabel="Menyimpan…" className="justify-self-start">Simpan Berkas</SubmitButton>
    </form>
  );
}
