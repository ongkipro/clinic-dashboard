"use client";
// Forms of Pajak (0261), finance only. A refusal keeps what was typed; a saved form starts empty again.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type FormState, markAction, turnoverAction, unmarkAction } from "./actions";

function useForm(action: (p: FormState, f: FormData) => Promise<FormState>) {
  const [s, act] = useActionState<FormState, FormData>(action, {});
  const n = s.n ?? 0;
  const [key, setKey] = useState(() => ({ n: 0, id: crypto.randomUUID() }));
  if (key.n !== n) setKey({ n, id: crypto.randomUUID() });
  const [saved, setSaved] = useState(0);
  if (s.ok && saved !== n) setSaved(n);
  return { s, act, saved, key: <input type="hidden" name="key" value={key.id} /> };
}
const form = "grid min-w-0 max-w-3xl gap-3 pb-2";
const pair = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 @t2/page:grid-cols-2";

export function MarkForm({ ctx, today }: { ctx: RenderedContext; today: string }) {
  const { s, act, saved, key } = useForm(markAction);
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Catat faktur pajak" className={form}>
      <ContextFields ctx={ctx} />{key}
      <div key={saved} className="grid min-w-0 gap-3">
        <Field label="Nomor tagihan">{(c) => <input {...c} name="invoice" required maxLength={60} autoComplete="off" placeholder="Contoh: INV-KMG-202612-0042" className={FIELD_INPUT} />}</Field>
        <div className={pair}>
          <Field label="Nomor faktur pajak">{(c) => <input {...c} name="number" required maxLength={40} autoComplete="off" placeholder="Salin dari faktur pajak" className={FIELD_INPUT} />}</Field>
          <Field label="Tanggal faktur">{(c) => <FormDatePicker {...c} name="issued_on" max={today} required />}</Field>
        </div>
      </div>
      <FormNotice answer={s} />
      <SubmitButton className="justify-self-start">Simpan Faktur</SubmitButton>
    </form>
  );
}

export function UnmarkForm({ ctx, id, invoice }: { ctx: RenderedContext; id: string; invoice: string }) {
  const { s, act, key } = useForm(unmarkAction);
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <Disclosure summary={<>Batalkan<span className="sr-only">{` catatan faktur ${invoice}`}</span></>}>
      <form action={act} onReset={(e) => e.preventDefault()} aria-label={`Batalkan catatan faktur ${invoice}`} className={form}>
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="id" value={id} />
        <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={10} maxLength={500} placeholder="Contoh: nomor faktur salah" className={FIELD_INPUT} />}</Field>
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">Batalkan Catatan</SubmitButton>
      </form>
    </Disclosure>
  );
}

export function TurnoverForm({ ctx, year, amount }: { ctx: RenderedContext; year: number; amount: number | null }) {
  const { s, act, saved, key } = useForm(turnoverAction);
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Omzet sebelum aplikasi" className={form}>
      <ContextFields ctx={ctx} />{key}
      <div key={saved} className="grid min-w-0 gap-3">
        <Field label={`Omzet ${year} sebelum memakai aplikasi`}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" required defaultValue={amount === null ? "" : String(amount)} placeholder="0" />}</Field>
        <Field label="Sumber angka">{(c) => <input {...c} name="source" required minLength={10} maxLength={500} placeholder="Misalnya: laporan penjualan sistem lama" className={FIELD_INPUT} />}</Field>
      </div>
      <FormNotice answer={s} />
      <SubmitButton className="justify-self-start">Simpan Omzet</SubmitButton>
    </form>
  );
}
