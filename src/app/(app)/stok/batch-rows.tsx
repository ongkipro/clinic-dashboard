"use client";
// The batches of one Pindah Stok or Kirim Transfer, a row each, so a box with eight products is one move and not eight. The rows post in
// order as repeated `batch` and `<qtyName>` fields; a batch chosen in one row is not offered in another. The parent gives a key per depot.
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormCombobox } from "../../../components/ui/form-select";

const MAX_ROWS = 20;
type Option = { id: string; label: string };
export function BatchRows({ options, qtyName, placeholder, onBatches, start }: { options: Option[]; qtyName: string; placeholder: string; onBatches?: (ids: string[]) => void; /** filled in to begin with (GF-3) */ start?: { batch: string; quantity: string }[] }) {
  const [rows, setRows] = useState<{ uid: number; batch: string; quantity?: string }[]>(() => (start?.length ? start.map((r, uid) => ({ uid, ...r })) : [{ uid: 0, batch: "" }]));
  const put = (next: typeof rows) => { setRows(next); onBatches?.(next.map((r) => r.batch)); };
  const taken = new Set(rows.map((r) => r.batch).filter(Boolean));
  return (
    <div className="grid min-w-0 gap-4">
      {rows.map(({ uid, batch, quantity }, at) => (
        <fieldset key={uid} className={`m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 border-0 border-t border-border p-0 pt-4 first-of-type:border-t-0 first-of-type:pt-0 ${rows.length > 1 ? "min-[700px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]" : "min-[700px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"}`}>
          <legend className="sr-only">{`Barang ${at + 1}`}</legend>
          <Field label="Batch" help={options.length === 0 ? "Tidak ada stok layak pakai di depot asal. Pilih depot asal yang lain." : undefined}>{(c) => (
            <FormCombobox {...c} name="batch" required value={batch} onValueChange={(v) => put(rows.map((r) => (r.uid === uid ? { ...r, batch: v } : r)))} searchPlaceholder="Cari batch stok…">
              <option value="" disabled>{options.length === 0 ? "Tidak ada batch" : "Pilih batch"}</option>
              {options.filter((o) => o.id === batch || !taken.has(o.id)).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Jumlah">{(c) => <FormInput {...c} lock="none" inputMode="decimal" name={qtyName} required defaultValue={quantity} placeholder={placeholder} />}</Field>
          {rows.length > 1 && <Button type="button" variant="ghost" aria-label={`Hapus barang ${at + 1}`} onClick={() => put(rows.filter((r) => r.uid !== uid))} className="justify-self-start min-[700px]:mt-7"><X aria-hidden="true" />Hapus</Button>}
        </fieldset>
      ))}
      {rows.length < Math.min(MAX_ROWS, options.length) && <Button type="button" variant="outline" onClick={() => put([...rows, { uid: Math.max(...rows.map((r) => r.uid)) + 1, batch: "" }])} className="justify-self-start"><Plus aria-hidden="true" />Tambah Barang</Button>}
    </div>
  );
}
