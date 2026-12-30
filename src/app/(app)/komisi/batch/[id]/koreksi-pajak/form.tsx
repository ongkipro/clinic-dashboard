"use client";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../../../components/templates/form-page";
import { Field } from "../../../../../../components/ui/field";
import { FormInput } from "../../../../../../components/ui/form-input";
import { FormNotice } from "../../../../../../components/ui/form-notice";
import { FormSelect } from "../../../../../../components/ui/form-select";
import { Key } from "../../../../../../components/ui/form-key";
import { wholeOf } from "../../../../../../lib/form";
import type { RenderedContext } from "../../../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../../../kasir/confirm";
import { correctTaxAction, type KomisiState } from "../../../actions";
import { rp } from "../../../labels";

const MORE = [["transfer", "Dikembalikan orang itu lewat transfer"], ["petty_cash", "Dikembalikan tunai ke kas kecil"], ["salary", "Dipotong dari gajinya"], ["clinic", "Ditanggung klinik"]];
const LESS = [["transfer", "Dibayarkan ke orang itu lewat transfer"], ["petty_cash", "Dibayarkan tunai dari kas kecil"], ["salary", "Ditambahkan ke gajinya"]];

export function TaxCorrectionForm({ ctx, batch, people }: { ctx: RenderedContext; batch: string; people: { id: string; name: string; now: number }[] }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(correctTaxAction, {});
  const v = s.values ?? {};
  const [who, setWho] = useState(v.staff_id ?? (people.length === 1 ? people[0].id : ""));
  const [right, setRight] = useState(v.withheld ?? "");
  const p = people.find((x) => x.id === who);
  const diff = p && !Number.isNaN(wholeOf(right)) ? wholeOf(right) - p.now : 0;
  const refused = people.find((x) => x.id === v.staff_id);
  const was = refused && !Number.isNaN(wholeOf(v.withheld ?? "")) ? wholeOf(v.withheld ?? "") - refused.now : 0; // the refused difference: a method is kept only while the money goes the same way
  const ask = () => (p && diff !== 0 ? `Koreksi pajak ${p.name} dari ${rp(p.now)} menjadi ${rp(p.now + diff)}? Koreksi tidak dapat dihapus, hanya dikoreksi lagi.` : null);
  return (
    <form action={act} aria-label="Koreksi pajak" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key key={`k${s.n ?? 0}`} /><input type="hidden" name="batch" value={batch} /><input type="hidden" name="seen" value={p?.now ?? ""} />
      <FormSection title="Pajak yang seharusnya" description="Isi jumlah pajak yang benar, bukan selisihnya."
        foot={<><FormNotice answer={s} /><FormFoot note="Selisihnya masuk ke Utang PPh 21 dan muncul di slip sebagai baris sendiri."><ConfirmSubmit label="Simpan Koreksi" variant="default" pending={pending} ask={ask} /></FormFoot></>}>
        <Field label="Penerima" help={p && `Pajak yang tercatat ${rp(p.now)}`}>{(c) => (
          <FormSelect {...c} name="staff_id" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Pilih orang</option>
            {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Pajak yang benar (Rp)" help={diff === 0 ? undefined : diff > 0 ? `Kurang dipotong ${rp(diff)}` : `Terlalu banyak dipotong ${rp(-diff)}`}>
          {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="withheld" value={right} onChange={(e) => setRight(e.target.value)} placeholder="Contoh: 300.000" className="tabular-nums" />}
        </Field>
        <Field label="Penyelesaian selisih">{(c) => (
          <FormSelect {...c} name="method" defaultValue={was < 0 === diff < 0 ? v.method ?? "" : ""} key={diff < 0 ? "less" : "more"}>
            <option value="">Pilih penyelesaian</option>
            {(diff < 0 ? LESS : MORE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Alasan">{(c) => <FormInput {...c} name="reason" defaultValue={v.reason ?? ""} maxLength={300} placeholder="Contoh: jasa dokter yang dibayar pasien salah isi" />}</Field>
      </FormSection>
    </form>
  );
}
