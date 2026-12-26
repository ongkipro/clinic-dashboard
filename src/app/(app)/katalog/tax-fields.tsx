"use client";
// The tax fields of a service, product or package (T2, 0352): what the app proposes for this kind, ready basis texts, both views where the law is
// disputed, and who answers for an exempt item. Used by Master Layanan and Katalog; the action refuses an exempt item of a PKP without a name.
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSelect } from "../../../components/ui/form-select";
import { splitBasis, TAX_BASIS, TAX_HELP, taxSuggestion } from "../../../modules/tax/start";
import { TAX_LABEL } from "./labels";

export function TaxFields({ kind, category, tax, basis, by, pkp, isNew, bad }: {
  kind: string; category?: string; tax: string; basis: string; by?: string; pkp: boolean; isNew: boolean; bad: (k: string) => string | undefined;
}) {
  const stored = splitBasis(basis);
  const [picked, setPicked] = useState(tax);
  const [text, setText] = useState(stored.text);
  const s = taxSuggestion(kind, category);
  const exempt = picked === "exempt_medical";
  const ready = exempt ? TAX_BASIS.exempt : picked === "taxable_goods" ? TAX_BASIS.goods : picked === "taxable_service" ? TAX_BASIS.taxable : "";
  return (
    <>
      <div className="grid min-w-0 gap-1 text-sm">
        <p className="m-0 text-muted-foreground [overflow-wrap:anywhere]"><span className="font-medium text-foreground">Usulan: </span>{s.text}</p>
        {s.views && (
          <Disclosure summary="Dua pandangan">
            <ul className="m-0 grid list-none gap-2 p-0 text-muted-foreground">{s.views.map((v) => <li key={v} className="[overflow-wrap:anywhere]">{v}</li>)}</ul>
          </Disclosure>
        )}
        {s.category && picked !== s.category && (
          <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => { setPicked(s.category!); setText(s.basis); }}>Pakai usulan</Button>
        )}
      </div>
      <Field label="Kategori pajak" help={isNew ? (pkp ? TAX_HELP.pkp : TAX_HELP.other) : undefined} error={bad("tax_category")}>
        {(c) => (
          <FormSelect {...c} name="tax_category" value={picked} onChange={(e) => setPicked(e.target.value)} placeholder="Pilih kategori pajak">
            {Object.entries(TAX_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}
      </Field>
      <Field label="Dasar kategori pajak" help="Mengapa kategori ini berlaku (dasar yang dipakai bila kantor pajak bertanya)." error={bad("tax_basis")}>
        {(c) => <FormInput {...c} name="tax_basis" value={text} onChange={(e) => setText(e.target.value)} placeholder="Tulis dasarnya" />}
      </Field>
      {ready && text.trim() !== ready && (
        <Button type="button" variant="ghost" size="sm" className="h-auto min-h-9 justify-self-start whitespace-normal text-left" onClick={() => setText(ready)}>{`Pakai teks: ${ready}`}</Button>
      )}
      {exempt && (
        <Field label="Penanggung jawab pilihan bebas PPN" help={pkp ? "Nama dan jabatan orang klinik yang bertanggung jawab atas pilihan ini." : "Nama dan jabatan orang klinik. Wajib setelah klinik menjadi PKP."} error={bad("tax_by")}>
          {(c) => <FormInput {...c} name="tax_by" maxLength={100} defaultValue={by ?? stored.by} placeholder="Contoh: Rina, Keuangan" />}
        </Field>
      )}
    </>
  );
}
