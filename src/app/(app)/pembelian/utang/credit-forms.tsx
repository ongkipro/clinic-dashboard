"use client";
// Supplier credits that do not end as a deduction (0256, rulebook 81 and 82): give up one that never came (finance asks, the owner decides or
// does it alone), and money the supplier paid back by bank instead.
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
import { ConfirmSubmit } from "../../kasir/confirm";
import { type BuyFormState, creditRefundAction, writeOffAction } from "../actions";
import { Key, stay } from "../forms";
import { rp } from "../labels";

export function WriteOffForm({ ctx, ret, label, amount, owner }: { ctx: RenderedContext; ret: string; label: string; amount: number; owner: boolean }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(writeOffAction, {});
  const verb = owner ? "Hapus Tagihan" : "Minta Hapus Tagihan";
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <Disclosure tone="danger" summary={<>{verb}<span className="sr-only">{` ${label}`}</span></>}>
      <form action={act} onReset={stay} aria-label={`${verb} ${label}`} className="grid min-w-0 max-w-3xl gap-2 pb-2">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="return" value={ret} />
        <p className="m-0 max-w-[65ch] text-sm">{owner ? `${rp(amount)} dicatat sebagai kerugian cabang ini.` : `Owner memutuskan di Persetujuan. Bila disetujui, ${rp(amount)} dicatat sebagai kerugian cabang ini.`}</p>
        <Field label="Alasan" error={s.fields?.reason}>{(c) => <input {...c} name="reason" required minLength={10} maxLength={300} placeholder="Contoh: pemasok menolak menerbitkan nota kredit" className={FIELD_INPUT} />}</Field>
        <FormNotice answer={s} />
        <ConfirmSubmit label={verb} pending={pending}
          ask={(f) => String(f.get("reason") ?? "").trim().length < 10 ? null : `${verb} ke ${label} senilai ${rp(amount)}? Returnya tetap tercatat.`} />
      </form>
    </Disclosure>
  );
}

export function CreditRefundForm({ ctx, credit, label, available, today }: { ctx: RenderedContext; credit: string; label: string; available: number; today: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(creditRefundAction, {});
  const [date, setDate] = useState(today);
  const err = s.fields ?? {};
  return (
    <Disclosure summary={<>Catat Uang Kembali<span className="sr-only">{` ${label}`}</span></>}>
      <form action={act} onReset={stay} aria-label={`Catat uang kembali ${label}`} className="grid min-w-0 max-w-3xl gap-3 pb-2">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="credit" value={credit} />
        <p className="m-0 max-w-[65ch] text-sm">Bila pemasok mentransfer uangnya, bukan memotong faktur berikutnya.</p>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2">
          <Field label="Jumlah masuk bank (Rp)" error={err.amount}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" required defaultValue={available} />}</Field>
          <Field label="Tanggal masuk" error={err.date}>{(c) => <FormDatePicker {...c} name="date" required value={date} onValueChange={setDate} max={today} />}</Field>
          <Field label="Nomor referensi transfer" error={err.reference}>{(c) => <input {...c} name="reference" required maxLength={40} placeholder="Contoh: TRF-20261224" className={FIELD_INPUT} />}</Field>
        </div>
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">Simpan Uang Kembali</SubmitButton>
      </form>
    </Disclosure>
  );
}
