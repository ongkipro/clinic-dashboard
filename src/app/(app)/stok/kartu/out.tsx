"use client";
// Catat Barang Keluar (0388): a broken bottle, or what the clinic used itself, leaves the shelf without a patient. The database decides which goods may.
import { PackageMinus } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { OutOptions } from "../../../../modules/inventory/outs";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type StockFormState, takeOutAction } from "../actions";
import { date, qty } from "../labels";

export function OutForm({ ctx, name, unit, options }: { ctx: RenderedContext; name: string; unit: string; options: OutOptions }) {
  const [s, act] = useActionState<StockFormState, FormData>(takeOutAction, {});
  // Kept here: a refusal must not empty what was chosen (React resets the form after every answer).
  const only = options.batches.length === 1 ? `${options.batches[0].batch_id}:${options.batches[0].depot_id}` : "";
  const [v, setV] = useState({ reason: "", batch: only, quantity: "", note: "" });
  const put = (x: Partial<typeof v>) => setV((o) => ({ ...o, ...x }));
  // Emptied once saved, so the next one starts clean.
  const [seen, setSeen] = useState(s);
  if (seen !== s) {
    setSeen(s);
    if (s.ok) setV({ reason: "", batch: only, quantity: "", note: "" });
  }
  return (
    <FormSheet label="Catat Barang Keluar" icon={<PackageMinus aria-hidden="true" />} note={`${name}. Untuk barang yang rusak atau dipakai klinik sendiri, bukan untuk pasien.`} answer={s}>{(key, fresh) => options.allowed && options.batches.length > 0 ? (
      <form action={act} aria-label="Catat barang keluar" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <Field label="Alasan">{(c) => (
          <FormSelect {...c} name="reason" required requiredMessage="Pilih alasannya." value={v.reason} onValueChange={(reason) => put({ reason })}>
            <option value="" disabled>Pilih alasan</option>
            <option value="broken">Rusak atau pecah</option>
            <option value="clinic_use">Dipakai klinik</option>
          </FormSelect>
        )}</Field>
        <Field label="Batch">{(c) => (
          <FormSelect {...c} name="batch" required requiredMessage="Pilih batch yang keluar." value={v.batch} onValueChange={(batch) => put({ batch })}>
            <option value="" disabled>Pilih batch</option>
            {options.batches.map((b) => <option key={`${b.batch_id}:${b.depot_id}`} value={`${b.batch_id}:${b.depot_id}`}>{`${b.batch_no}, ${b.depot}, sisa ${qty(b.held, unit)}, kedaluwarsa ${date(b.expiry)}`}</option>)}
          </FormSelect>
        )}</Field>
        <Field label={`Jumlah (${unit})`}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="quantity" required placeholder="Contoh: 1" value={v.quantity} onChange={(e) => put({ quantity: e.target.value })} />}</Field>
        <Field label="Keterangan" optional>{(c) => <input {...c} name="note" maxLength={300} value={v.note} onChange={(e) => put({ note: e.target.value })} placeholder="Contoh: jatuh saat ditata di rak" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    ) : (
      <div className="grid min-w-0 gap-4">
        <p className="m-0 text-sm [overflow-wrap:anywhere]">{options.allowed ? "Tidak ada stok layak pakai item ini di cabang ini. Batch yang kedaluwarsa atau ditahan dicatat di Pemusnahan."
          : "Obat, toksin, barang suntik, dan barang bernilai tinggi tidak dicatat di sini. Jumlahnya salah? Hitung stoknya. Batchnya rusak? Catat di Pemusnahan, dengan saksi."}</p>
        <div className="flex min-w-0 flex-wrap gap-2">
          {!options.allowed && <Button asChild variant="outline"><Link href="/stok/opname" className="no-underline">Buka Hitung Stok</Link></Button>}
          <Button asChild variant="outline"><Link href="/stok/pemusnahan" className="no-underline">Buka Pemusnahan</Link></Button>
        </div>
        <SheetButtons />
      </div>
    )}</FormSheet>
  );
}
