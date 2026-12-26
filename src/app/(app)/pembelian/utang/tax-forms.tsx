"use client";
// The VAT of a supplier invoice (0256, rulebook 96): what Catat Faktur asks about it, and finance's credit of it on the invoice. Without a
// credit it is part of what the goods cost; with one it moves to PPN Masukan.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type BuyFormState, vatCreditAction } from "../actions";
import { ONE, stay } from "../form-parts";
import { rp } from "../labels";

export type TaxTyped = { mode: "" | "under" | "inside"; amount: string };
export function InvoiceTaxSection({ typed, onTyped, err }: { typed: TaxTyped; onTyped: (t: TaxTyped) => void; err: Record<string, string> }) {
  const [date, setDate] = useState("");
  return (
    <FormSection title="PPN di faktur" description="Isi bila pemasok menagih PPN. Selama belum dikreditkan, PPN ini ikut harga beli barangnya.">
      <Field label="PPN" error={err.tax_mode}>{(c) => (
        <FormSelect {...c} name="tax_mode" value={typed.mode} onChange={(e) => onTyped({ ...typed, mode: e.target.value as TaxTyped["mode"] })}>
          <option value="">Tidak ada PPN di faktur ini</option>
          <option value="under">Ditambahkan di bawah harga barang</option>
          <option value="inside">Sudah termasuk di harga barang</option>
        </FormSelect>
      )}</Field>
      {typed.mode && (
        <>
          <Field label="Jumlah PPN (Rp)" error={err.tax_amount}>{(c) => (
            <FormInput {...c} lock="digits" preview="rupiah" name="tax_amount" required value={typed.amount} onChange={(e) => onTyped({ ...typed, amount: e.target.value })} placeholder="Salin dari faktur" />
          )}</Field>
          <Field label="Nomor faktur pajak (opsional)" error={err.tax_number} help="Tanpa nomor dan tanggal ini, PPN tidak dapat dikreditkan.">{(c) => (
            <input {...c} name="tax_number" maxLength={30} inputMode="numeric" placeholder="Contoh: 0400002600000001" className={FIELD_INPUT} />
          )}</Field>
          <Field label="Tanggal faktur pajak (opsional)" error={err.tax_date}>{(c) => <FormDatePicker {...c} name="tax_date" value={date} onValueChange={setDate} />}</Field>
        </>
      )}
    </FormSection>
  );
}

// Finance, on the invoice: all of the VAT that was not credited yet, in the tax month it is reported in.
export function VatCreditForm({ ctx, invoice, left, number, today }: { ctx: RenderedContext; invoice: string; left: number; number: string; today: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(vatCreditAction, {});
  const [date, setDate] = useState(today);
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <form action={act} onReset={stay} aria-label="Kreditkan PPN faktur" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="invoice" value={invoice} /><input type="hidden" name="number" value={number} />
      <p className="m-0 max-w-[65ch] text-sm">{`${rp(left)} pindah dari harga beli ke PPN Masukan, dan mengurangi PPN yang disetor klinik.`}</p>
      <input type="hidden" name="amount" value={left} />
      <Field className={ONE} label="Dikreditkan pada tanggal" error={s.fields?.date} help="Bulannya menjadi masa pajak pelaporannya.">{(c) => <FormDatePicker {...c} name="date" required value={date} onValueChange={setDate} max={today} />}</Field>
      <FormNotice answer={s} />
      <SubmitButton className="justify-self-start">Kreditkan PPN</SubmitButton>
    </form>
  );
}
