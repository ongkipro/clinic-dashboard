"use client";
// Tax per person, typed as the accountant worked it out; the app calculates none. 0 is an answer, empty is not.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../../../components/templates/form-page";
import { Field } from "../../../../../../components/ui/field";
import { FormInput } from "../../../../../../components/ui/form-input";
import { FormNotice } from "../../../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../../../components/ui/form-segmented";
import type { RenderedContext } from "../../../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../../../kasir/confirm";
import { type KomisiState, markPaidAction } from "../../../actions";
import { rp } from "../../../labels";

const Key = () => { const [k] = useState(() => crypto.randomUUID()); return <input type="hidden" name="key" value={k} />; };

export function TaxedPaymentForm({ ctx, batch, people }: { ctx: RenderedContext; batch: string; people: { id: string; name: string; before: number }[] }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(markPaidAction, {});
  const v = s.values ?? {};
  const total = people.reduce((a, p) => a + p.before, 0);
  const ask = (f: FormData) => {
    const typed = people.map((p) => String(f.get(`tax_${p.id}`) ?? "").trim());
    if (typed.some((t) => !t)) return null; // the answer says what is missing
    const tax = typed.reduce((a, t) => a + Number(t.replace(/\D/g, "")), 0);
    return `Tandai dibayar lewat ${f.get("method") === "cash" ? "tunai dari kas kecil" : "transfer"}? Komisi ${rp(total)}, pajak dipotong ${rp(tax)}, uang keluar ${rp(total - tax)}. Status dibayar tidak dapat dibatalkan.`;
  };
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Catat pembayaran dan pajak" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="batch" value={batch} />
      <FormSection title={`Komisi ${rp(total)} sebelum pajak`} description="Isi pajak yang dipotong menurut hitungan akuntan. Isi 0 bila tidak ada."
        foot={<><FormNotice answer={s} /><FormFoot note="Pajak yang dipotong dicatat sebagai utang pajak sampai Anda menyetorkannya."><ConfirmSubmit label="Tandai Dibayar" variant="default" pending={pending} ask={ask} /></FormFoot></>}>
        <Field label="Cara bayar">{(c) => <FormSegmented {...c} name="method" defaultValue={v.method ?? "transfer"} options={[{ value: "transfer", label: "Transfer" }, { value: "cash", label: "Tunai dari Kas Kecil" }]} />}</Field>
        {people.map((p) => (
          <Field key={p.id} label={`Pajak ${p.name} (Rp)`} help={`Komisi ${rp(p.before)}`}>{(c) => <FormInput {...c} lock="rupiah" name={`tax_${p.id}`} defaultValue={v[`tax_${p.id}`] ?? ""} placeholder="Contoh: 300.000" className="tabular-nums" />}</Field>
        ))}
      </FormSection>
    </form>
  );
}
