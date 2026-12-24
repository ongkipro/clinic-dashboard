"use client";
// The forms of a count added by 0217 (P16, N08): Barang Temuan (stock on the shelf the system does not know) and the reason of a line written
// after the decision. A refusal keeps what was typed.
import { PackageSearch } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { stay } from "../../pembelian/form-parts";
import { addFoundAction, noteLineAction, type StockFormState } from "../actions";

type Option = { id: string; name: string; barcode?: string };

export function FoundForm({ ctx, count, items, depots, pharmacist }: { ctx: RenderedContext; count: string; items: Option[]; depots: Option[]; pharmacist: boolean }) {
  const [s, act] = useActionState<StockFormState, FormData>(addFoundAction, {});
  const v = s.values ?? {};
  return (
    <FormSheet label="Tambah Barang Temuan" icon={<PackageSearch aria-hidden="true" />} note="Untuk barang di rak yang tidak ada di daftar hitungan. Selalu menunggu persetujuan sebelum menambah stok." answer={s}>{(key, fresh) => (
      <form action={act} key={`f${s.n ?? 0}`} onReset={stay} aria-label="Tambah barang temuan" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="count" value={count} />
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 min-[700px]:grid-cols-2">
          <Field label="Item">{(c) => (
            <FormCombobox {...c} name="found_item" required requiredMessage="Pilih item yang ditemukan." defaultValue={v.found_item ?? ""} searchPlaceholder="Cari item…">
              <option value="" disabled>Pilih item</option>
              {items.map((i) => <option key={i.id} value={i.id} data-keywords={i.barcode}>{i.name}</option>)}
            </FormCombobox>
          )}</Field>
          {depots.length > 1 && <Field label="Depot">{(c) => (
            <FormSelect {...c} name="found_depot" defaultValue={v.found_depot ?? depots[0].id}>{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect>
          )}</Field>}
          <Field label="Nomor batch">{(c) => <FormInput {...c} lock="uppercaseCode" name="batch_no" required maxLength={40} defaultValue={v.batch_no} placeholder="Contoh: B260401" />}</Field>
          <Field label="Kedaluwarsa" help="Tanpa tanggal yang terbaca, barang tidak dapat masuk stok.">{(c) => <FormDatePicker {...c} name="expiry" required defaultValue={v.expiry} />}</Field>
          <Field label="Jumlah ditemukan">{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="counted" required defaultValue={v.counted} placeholder="Contoh: 5 atau 2,5" />}</Field>
          <Field label="Asal barang" help={pharmacist ? "Barang yang asalnya belum jelas dikarantina dulu." : "Barang yang asalnya belum jelas dicatat oleh apoteker."}>{(c) => (
            <FormSelect {...c} name="source" defaultValue={v.source || "jelas"}>
              <option value="jelas">Asal jelas, ada bukti</option>
              {pharmacist && <option value="belum">Belum jelas, karantina</option>}
            </FormSelect>
          )}</Field>
        </div>
        <Field label="Ditemukan di mana dan bagaimana">{(c) => <textarea {...c} name="note" required minLength={3} maxLength={300} rows={2} defaultValue={v.note} placeholder="Contoh: di laci bawah kulkas, belum tercatat saat pindah" className={FIELD_TEXTAREA} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Barang Temuan" />
      </form>
    )}</FormSheet>
  );
}

export function NoteForm({ ctx, count, line, label }: { ctx: RenderedContext; count: string; line: string; label: string }) {
  const [s, act] = useActionState<StockFormState, FormData>(noteLineAction, {});
  const n = s.n ?? 0;
  const [key, setKey] = useState(() => ({ n, id: crypto.randomUUID() }));
  if (key.n !== n) setKey({ n, id: crypto.randomUUID() });
  return (
    <form action={act} onReset={stay} aria-label={`Alasan selisih ${label}`} className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key.id} /><input type="hidden" name="count" value={count} /><input type="hidden" name="line" value={line} />
      <input aria-label={`Alasan selisih ${label}`} name="note" required minLength={3} maxLength={300} defaultValue={s.values?.note} placeholder="Tulis alasannya" className={FIELD_INPUT} />
      <SubmitButton variant="outline" size="sm">Simpan Alasan</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}
