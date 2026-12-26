"use client";
// The PO form of Buat PO (a new draft) and Ubah PO (a draft filled in; its supplier stays), posted to one action (poSaveAction). What was
// typed or chosen stays after a refusal; a saved PO opens.
import { Percent, Plus, X } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import { typedAmount } from "../../../../lib/form";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { formatQtyId } from "../../../../modules/import/sheet";
import { type BuyFormState, poSaveAction } from "../actions";
import { FORM, FormEnd, stay } from "../form-parts";
import { date, rp } from "../labels";
import type { LastPrice } from "../../../../modules/purchasing/payables/payables";
import { type EditLine, linesTotal, MAX_LINES, netPrice, type Off } from "./[id]/ubah/model";

export function PoForm({ ctx, branch, back, po, suppliers = [], chosen = "", lines = [], items, packs = {}, last = {}, request }: {
  chosen?: string; // the supplier whose page led here
  request?: string; // GF-3: the Permintaan Barang this PO answers
  ctx: RenderedContext; branch: string | null; back: string; po?: { id: string; supplier: string; expected: string | null; note: string | null; version: string }; suppliers?: { id: string; name: string }[];
  lines?: EditLine[]; items: { id: string; name: string; unit: string }[];
  packs?: Record<string, { purchase_unit: string; pack_size: string }>; // N08: the items bought per pack
  last?: Record<string, LastPrice>; // per use unit, at the last receipt in the branch
}) {
  const [s, act] = useActionState<BuyFormState, FormData>(poSaveAction, {});
  // `slot` is the row's number in the posted fields (item:<slot>, 0 to 19); a removed row frees it, so removing one leaves the others untouched.
  // `after` is the answer a row was added under: a refusal of the row that had its slot before is not this row's.
  const [rows, setRows] = useState<{ uid: number; slot: number; item: string; line?: EditLine; after?: BuyFormState; quantity: string; price: string; pack?: boolean; off?: Off }[]>(() =>
    lines.length > 0 ? lines.map((line, i) => ({ uid: i, slot: i, item: line.item, line, quantity: line.quantity, price: line.price, off: line.off })) : [{ uid: 0, slot: 0, item: "", quantity: "", price: "" }]);
  const put = (uid: number, x: Partial<(typeof rows)[number]>) => setRows((all) => all.map((r) => (r.uid === uid ? { ...r, ...x } : r)));
  const total = linesTotal(rows);
  const [supplier, setSupplier] = useState(chosen);
  const [expected, setExpected] = useState(po?.expected ?? "");
  const free = Array.from({ length: MAX_LINES }, (_, i) => i).find((i) => !rows.some((r) => r.slot === i));
  return (
    <form action={act} onReset={stay} aria-label={po ? "Ubah PO" : "Buat PO"} className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      {po && <><input type="hidden" name="po" value={po.id} /><input type="hidden" name="supplier" value={po.supplier} /><input type="hidden" name="version" value={po.version} /></>}{branch && <input type="hidden" name="branch" value={branch} />}{request && <input type="hidden" name="request" value={request} />}
      <FormSection title="Data PO" description={po ? "Kapan barang diharapkan datang, dan catatannya." : "Dipesan ke siapa, dan kapan barang diharapkan datang."}>
        {!po && <Field label="Pemasok" error={s.fields?.supplier}>{(c) => (
          <FormCombobox {...c} name="supplier" required value={supplier} onChange={(e) => setSupplier(e.target.value)} searchPlaceholder="Cari pemasok…">
            <option value="" disabled>Pilih pemasok</option>
            {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormCombobox>
        )}</Field>}
        <Field label="Perkiraan tiba" optional error={s.fields?.expected}>{(c) => <FormDatePicker {...c} name="expected" value={expected} onValueChange={setExpected} />}</Field>
        <Field label="Catatan" optional>{(c) => <input {...c} name="note" maxLength={300} defaultValue={po?.note ?? ""} placeholder="Tulis catatan untuk PO ini" className={FIELD_INPUT} />}</Field>
      </FormSection>
      <FormSection title="Barang yang dipesan" stacked description={`Satu baris untuk satu barang, paling banyak ${MAX_LINES} baris.`}>
      {rows.map(({ uid, slot: i, item, line, after, price, off, pack: perPack }, at) => {
        const err = (s !== after && s.fields) || {};
        const pack = packs[item];
        const was = last[item];
        const unit = items.find((x) => x.id === item)?.unit ?? "";
        const list = typedAmount(price);
        const net = off?.value && list > 0 ? netPrice(list, off) : null;
        return (
          <fieldset key={uid} className={`m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 border-0 border-t border-border p-0 pt-4 first-of-type:border-t-0 first-of-type:pt-0 ${rows.length > 1 ? "min-[700px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]" : "min-[700px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]"}`}>
            <legend className="sr-only">{`Baris ${at + 1}`}</legend>
            <Field label={`Item ${at + 1}`} error={err[`item:${i}`]}>{(c) => (
              <FormCombobox {...c} name={`item:${i}`} value={item} onChange={(e) => put(uid, { item: e.target.value, pack: false })} searchPlaceholder="Cari item…">
                <option value="" disabled>Pilih item</option>
                {items.map((x) => <option key={x.id} value={x.id}>{`${x.name} (${x.unit})`}</option>)}
              </FormCombobox>
            )}</Field>
            {pack && <Field label="Diisi dalam" className="min-[700px]:col-span-full min-[700px]:row-start-2 min-[700px]:max-w-xs" help={`1 ${pack.purchase_unit} = ${formatQtyId(Number(pack.pack_size))} ${unit}. PO dicatat dalam ${unit}.`}>{(c) => (
              <FormSelect {...c} key={item} name={`per:${i}`} defaultValue="" onValueChange={(v) => put(uid, { pack: v === "pack" })}><option value="">{unit}</option><option value="pack">{pack.purchase_unit}</option></FormSelect>
            )}</Field>}
            <Field label="Jumlah" error={err[`qty:${i}`]}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name={`qty:${i}`} onChange={(e) => put(uid, { quantity: e.target.value })} defaultValue={line?.quantity ?? ""} placeholder="1.000 atau 2,5" />}</Field>
            <Field label="Harga satuan (Rp)" error={err[`price:${i}`]} help={was && `Terakhir ${rp(was.price * (perPack && pack ? Number(pack.pack_size) : 1))} per ${perPack && pack ? pack.purchase_unit : unit}, ${was.supplier}, ${date(was.on)}.`}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name={`price:${i}`} onChange={(e) => put(uid, { price: e.target.value })} defaultValue={line?.price ?? ""} placeholder="Contoh: 75.000" />}</Field>
            {/* beside the inputs, below the height of a label */}
            {rows.length > 1 && <Button type="button" variant="ghost" aria-label={`Hapus baris ${at + 1}`} onClick={() => setRows(rows.filter((x) => x.uid !== uid))} className="justify-self-start min-[700px]:mt-7"><X aria-hidden="true" />Hapus</Button>}
            {off ? (
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:col-span-full min-[700px]:grid-cols-[minmax(0,12rem)_minmax(0,12rem)_auto]">
                <Field label="Jenis diskon">{(c) => <FormSelect {...c} name={`offkind:${i}`} defaultValue={off.kind} onValueChange={(v) => put(uid, { off: { ...off, kind: v === "rp" ? "rp" : "pct" } })}><option value="pct">Persen</option><option value="rp">Rupiah</option></FormSelect>}</Field>
                <Field label={off.kind === "pct" ? "Diskon (%)" : `Diskon per ${(perPack && pack ? pack.purchase_unit : unit) || "satuan"} (Rp)`} error={err[`off:${i}`]} help={net !== null ? `Harga setelah diskon ${rp(net)}.` : undefined}>{(c) => (
                  <FormInput {...c} key={off.kind} lock={off.kind === "rp" ? "digits" : "none"} inputMode="decimal" preview={off.kind === "rp" ? "rupiah" : undefined} name={`off:${i}`} defaultValue={off.value} onChange={(e) => put(uid, { off: { ...off, value: e.target.value } })} placeholder={off.kind === "pct" ? "Contoh: 10" : "Contoh: 5000"} />
                )}</Field>
                <Button type="button" variant="ghost" aria-label={`Hapus diskon baris ${at + 1}`} onClick={() => put(uid, { off: undefined })} className="justify-self-start min-[700px]:mt-7"><X aria-hidden="true" />Hapus Diskon</Button>
              </div>
            ) : item && <Button type="button" variant="ghost" size="sm" aria-label={`Tambah diskon baris ${at + 1}`} onClick={() => put(uid, { off: { kind: "pct", value: "" } })} className="justify-self-start min-[700px]:col-span-full"><Percent aria-hidden="true" />Tambah Diskon</Button>}
          </fieldset>
        );
      })}
      {free !== undefined && <Button type="button" variant="outline" onClick={() => setRows([...rows, { uid: Math.max(0, ...rows.map((r) => r.uid)) + 1, slot: free, item: "", quantity: "", price: "", after: s }])} className="justify-self-start"><Plus aria-hidden="true" />Tambah Baris</Button>}
      {total !== null && <p className="m-0 flex min-w-0 flex-wrap justify-between gap-x-4 gap-y-1 border-0 border-t border-solid border-border pt-4 text-sm font-medium tabular-nums"><span>Total PO</span><output aria-label="Total PO">{rp(total)}</output></p>}
      </FormSection>
      <FormEnd answer={s} back={back}><SubmitButton>{po ? "Simpan Perubahan" : "Simpan Draf"}</SubmitButton></FormEnd>
    </form>
  );
}
