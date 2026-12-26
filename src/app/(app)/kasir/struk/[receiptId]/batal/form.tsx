"use client";
// The form of Batalkan Pembayaran: one reason, the whole receipt.
import Link from "next/link";
import { useActionState } from "react";
import { ContextFields } from "../../../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../../../components/templates/form-page";
import { Button, buttonVariants } from "../../../../../../components/ui/button";
import { Field } from "../../../../../../components/ui/field";
import { Key } from "../../../../../../components/ui/form-key";
import { FormNotice } from "../../../../../../components/ui/form-notice";
import { FIELD_INPUT } from "../../../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../../../modules/org/context/context";
import { useKept } from "../../../kept";
import { type CancelFormState, cancelPaymentAction, withdrawCancelAction } from "./actions";

export function CancelPaymentForm({ ctx, receipt, before }: { ctx: RenderedContext; receipt: string; before: string[] }) {
  const [s, act, pending] = useActionState<CancelFormState, FormData>(cancelPaymentAction, {});
  const kept = useKept(s);
  const back = <Link href={`/kasir/struk/${receipt}`} className={`${buttonVariants({ variant: s.ok ? "default" : "ghost" })} no-underline`}>{s.ok ? "Buka Struk" : "Kembali"}</Link>;
  if (s.ok) return <FormSection title="Pembatalan diajukan" stacked foot={<FormFoot>{back}</FormFoot>}><FormNotice answer={s} /></FormSection>;
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label="Ajukan pembatalan pembayaran" className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="receipt" value={receipt} />
      <FormSection title="Batalkan seluruh pembayaran ini" stacked foot={<FormFoot>{back}<Button type="submit" variant="destructive" aria-disabled={pending}>Ajukan Pembatalan</Button></FormFoot>}>
        {before.length > 0 && <ul className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm">{before.map((x) => <li key={x}>{x}</li>)}</ul>}
        <Field label="Alasan" error={s.fields?.reason}>
          {(c) => <textarea {...c} name="reason" rows={2} maxLength={500} {...kept("reason")} placeholder="Contoh: masuk ke tagihan pasien yang salah" className={`${FIELD_INPUT} py-2`} />}
        </Field>
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}

export function WithdrawCancel({ ctx, approval }: { ctx: RenderedContext; approval: string }) {
  const [s, act, pending] = useActionState<CancelFormState, FormData>(withdrawCancelAction, {});
  return (
    <form action={act} aria-label="Tarik pengajuan pembatalan" className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="approval" value={approval} />
      {!s.ok && <Button type="submit" variant="outline" size="sm" aria-disabled={pending}>Tarik Pengajuan</Button>}
      <FormNotice answer={s} />
    </form>
  );
}
