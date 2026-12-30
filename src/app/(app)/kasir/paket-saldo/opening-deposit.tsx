"use client";
// Pasangkan DP awal (HYG-AUDIT-114, DEC-133): an imported deposit has no appointment, so it is attached once to one of the patient's own
// appointments at its branch; it then pays that visit's bill like any booking deposit.
import { cn } from "cn";
import Link from "next/link";
import { useActionState, useId } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { buttonVariants } from "../../../../components/ui/button";
import { FormCombobox } from "../../../../components/ui/form-select";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_HINT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { useKept } from "../kept";
import { rp, when } from "../labels";
import { attachOpeningDepositAction, type PaketState } from "./actions";

// `amount` null: front office types what the old list says (rulebook 14) and never gets the amount from the page; the database compares it, and a
// difference goes to the manager.
export function OpeningDepositForm({ ctx, deposit, amount, appointments, book, tz }: {
  tz: string;
  ctx: RenderedContext; deposit: string; amount: number | null; appointments: { id: string; starts_at: string; service: string }[]; /** where this role books */ book: string | null;
}) {
  const [s, act] = useActionState<PaketState, FormData>(attachOpeningDepositAction, {});
  const kept = useKept(s);
  const id = useId();
  const match = amount === null;
  if (appointments.length === 0) return (
    <div className="grid min-w-0 justify-items-start gap-2">
      <p className={FIELD_HINT}>Buat janji pasien di cabang ini dulu, lalu pasangkan DP ke janji itu.</p>
      {book && <Link href={book} prefetch={false} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Buat Janji</Link>}
    </div>
  );
  return (
    <form action={act} key={`o${s.n ?? 0}`} aria-label={match ? "Pasangkan DP awal" : `Pasangkan DP awal ${rp(amount)}`} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="deposit" value={deposit} />
      <label htmlFor={`${id}-a`} className="grid min-w-0 content-start gap-2"><span className={FIELD_LABEL}>Janji</span>
        <FormCombobox id={`${id}-a`} name="appointment" {...kept("appointment", appointments[0]?.id, appointments)} searchPlaceholder="Cari janji…">
          {appointments.map((a) => <option key={a.id} value={a.id}>{`${when(a.starts_at, tz)} · ${a.service}`}</option>)}
        </FormCombobox>
      </label>
      {match && (
        <>
          <Field label="Nama di daftar DP lama" help="Tulis seperti di daftar DP dari sistem lama. Bila berbeda dengan data pasien, manajer yang memasangkan.">{(c) => <FormInput {...c} name="match_name" {...kept("match_name")} required maxLength={200} autoComplete="off" />}</Field>
          <Field label="Nomor HP di daftar DP lama">{(c) => <FormInput {...c} name="match_phone" {...kept("match_phone")} required inputMode="tel" maxLength={30} autoComplete="off" />}</Field>
          <Field label="Jumlah DP di daftar DP lama">{(c) => <FormInput {...c} name="match_amount" {...kept("match_amount")} required lock="rupiah" preview="rupiah" autoComplete="off" />}</Field>
        </>
      )}
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className="justify-self-start">Pasangkan DP ke Janji</SubmitButton>
    </form>
  );
}
