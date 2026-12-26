"use client";
// The form of Koreksi Metode: which payment (a split bill has several), the method that is right, its reference, why.
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../../../components/templates/form-page";
import { Button, buttonVariants } from "../../../../../../components/ui/button";
import { Field } from "../../../../../../components/ui/field";
import { FormInput } from "../../../../../../components/ui/form-input";
import { FormNotice } from "../../../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../../../components/ui/form-styles";
import { Key } from "../../../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../../../modules/org/context/context";
import { CardFields } from "../../../card-fields";
import { useKept } from "../../../kept";
import { rp } from "../../../labels";
import { tenderName } from "../../correction";
import { type CorrectionFormState, correctMethodAction, withdrawCorrectionAction } from "./actions";

export function CorrectionForm({ ctx, receipt, payments, methods }: { ctx: RenderedContext; receipt: string; payments: { id: string; method: string; amount: number }[]; methods: string[] }) {
  const [s, act, pending] = useActionState<CorrectionFormState, FormData>(correctMethodAction, {});
  const kept = useKept(s);
  const [picked, setPicked] = useState(payments[0]?.id ?? "");
  const [chosen, setMethod] = useState("");
  const [card, setCard] = useState<Record<string, string>>({});
  const back = <Link href={`/kasir/struk/${receipt}`} className={`${buttonVariants({ variant: s.ok ? "default" : "ghost" })} no-underline`}>{s.ok ? "Buka Struk" : "Kembali"}</Link>;
  if (s.ok) return <FormSection title="Koreksi diajukan" stacked foot={<FormFoot>{back}</FormFoot>}><FormNotice answer={s} /></FormSection>;
  const pay = payments.find((x) => x.id === picked) ?? payments[0];
  if (!pay) return null;
  const options = methods.filter((m) => m !== pay.method);
  const method = options.includes(chosen) ? chosen : "";
  const err = s.fields ?? {};
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label="Ajukan koreksi metode" className="min-w-0">
      <ContextFields ctx={ctx} /><Key />
      <FormSection title="Metode yang benar" foot={<FormFoot>{back}<Button type="submit" aria-disabled={pending}>Ajukan Koreksi</Button></FormFoot>}>
        {payments.length > 1 ? (
          <Field label="Pembayaran">
            {(c) => (
              <FormSelect {...c} name="payment" value={pay.id} onChange={(e) => setPicked(e.target.value)}>
                {payments.map((x) => <option key={x.id} value={x.id}>{`${tenderName(x.method)} · ${rp(x.amount)}`}</option>)}
              </FormSelect>
            )}
          </Field>
        ) : <input type="hidden" name="payment" value={pay.id} />}
        <Field label="Dibayar dengan" error={err.method} help={`Tercatat ${tenderName(pay.method)}, ${rp(pay.amount)}. Jumlahnya tidak berubah.`}>
          {(c) => <FormSegmented {...c} aria-label="Dibayar dengan" name="method" allowEmpty value={method} onValueChange={setMethod} options={options.map((m) => ({ value: m, label: tenderName(m) }))} />}
        </Field>
        {method === "edc" && <CardFields value={card} onChange={setCard} machine={false} />}
        {method === "qris_manual" ? (
          <Field label="Nomor referensi QRIS" error={err.reference} help="RRN atau ID transaksi dari aplikasi QRIS klinik.">
            {(c) => <FormInput {...c} lock="uppercaseCode" name="reference" {...kept("reference")} required minLength={6} maxLength={60} placeholder="Contoh: 412345678901" />}
          </Field>
        ) : (method === "edc" || method === "transfer") && (
          <Field label="Referensi (boleh kosong)">{(c) => <FormInput {...c} name="reference" {...kept("reference")} maxLength={60} placeholder={method === "edc" ? "Nomor trace di slip EDC" : "Nomor referensi transfer"} />}</Field>
        )}
        <Field label="Alasan" error={err.reason}>
          {(c) => <textarea {...c} name="reason" rows={2} maxLength={500} {...kept("reason")} placeholder="Contoh: salah tekan metode saat menerima pembayaran" className={`${FIELD_INPUT} py-2`} />}
        </Field>
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}

export function WithdrawCorrection({ ctx, approval }: { ctx: RenderedContext; approval: string }) {
  const [s, act, pending] = useActionState<CorrectionFormState, FormData>(withdrawCorrectionAction, {});
  return (
    <form action={act} aria-label="Tarik pengajuan koreksi" className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="approval" value={approval} />
      {!s.ok && <Button type="submit" variant="outline" size="sm" aria-disabled={pending}>Tarik Pengajuan</Button>}
      <FormNotice answer={s} />
    </form>
  );
}
