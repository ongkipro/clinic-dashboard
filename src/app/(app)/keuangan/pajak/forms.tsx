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
import { balanceVatAction, type FormState, markAction, turnoverAction, unmarkAction } from "./actions";

function useForm(action: (p: FormState, f: FormData) => Promise<FormState>) {
  const [s, act] = useActionState<FormState, FormData>(action, {});
  const n = s.n ?? 0;
  const [key, setKey] = useState(() => ({ n: 0, id: crypto.randomUUID() }));
  if (key.n !== n) setKey({ n, id: crypto.randomUUID() });
  const [saved, setSaved] = useState(0);
  if (s.ok && saved !== n) setSaved(n);
  return { s, act, saved, key: <input type="hidden" name="key" value={key.id} /> };
}
const form = "grid min-w-0 gap-3 pb-2";
// fields side by side as far as the card holds them: this form stands in a wide card and in a narrow column
const across = "grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15em),1fr))] items-start gap-3";

export function MarkForm({ ctx, today }: { ctx: RenderedContext; today: string }) {
  const { s, act, saved, key } = useForm(markAction);
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Catat faktur pajak" className={form}>
      <ContextFields ctx={ctx} />{key}
      <div key={saved} className={across}>
        <Field label="Nomor tagihan">{(c) => <input {...c} name="invoice" required maxLength={60} autoComplete="off" placeholder="Contoh: INV-KMG-202612-0042" className={FIELD_INPUT} />}</Field>
        <Field label="Nomor faktur pajak">{(c) => <input {...c} name="number" required maxLength={40} autoComplete="off" placeholder="Salin dari faktur pajak" className={FIELD_INPUT} />}</Field>
        <Field label="Tanggal faktur">{(c) => <FormDatePicker {...c} name="issued_on" max={today} required />}</Field>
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
      <div key={saved} className={across}>
        <Field label={`Omzet ${year} sebelum memakai aplikasi`}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" required defaultValue={amount === null ? "" : String(amount)} placeholder="0" />}</Field>
        <Field label="Sumber angka">{(c) => <input {...c} name="source" required minLength={10} maxLength={500} placeholder="Misalnya: laporan penjualan sistem lama" className={FIELD_INPUT} />}</Field>
      </div>
      <FormNotice answer={s} />
      <SubmitButton className="justify-self-start">Simpan Omzet</SubmitButton>
    </form>
  );
}

export function BalanceVatForm({ ctx, id, amount }: { ctx: RenderedContext; id: string; amount: string }) {
  const { s, act, key } = useForm(balanceVatAction);
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <Disclosure summary={<>Putuskan<span className="sr-only">{` PPN ${amount}`}</span></>}>
      <form action={act} onReset={(e) => e.preventDefault()} aria-label={`Putuskan PPN ${amount}`} className={form}>
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="id" value={id} />
        <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-medium">Keputusan</legend>
          {[["lowered", "Turunkan PPN, masuk SPT bulan ini"], ["cost", "Biarkan, catat sebagai biaya"]].map(([v, l]) => (
            <label key={v} className="flex min-h-[var(--target)] cursor-pointer items-center gap-2 text-sm"><input type="radio" name="decision" value={v} required className="size-4 shrink-0 accent-primary" />{l}</label>
          ))}
        </fieldset>
        <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder="Contoh: dipakai untuk tindakan medis" className={FIELD_INPUT} />}</Field>
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">Simpan Keputusan</SubmitButton>
      </form>
    </Disclosure>
  );
}
