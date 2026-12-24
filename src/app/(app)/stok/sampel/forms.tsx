"use client";
// Catat Sampel (P03): the product, how much, and who used it. A medicine is never in the list.
import { Plus } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { SampleList } from "../../../../modules/inventory/samples";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { sampleAction, type StockFormState } from "../actions";
import { date } from "../labels";

export function SampleForm({ ctx, options }: { ctx: RenderedContext; options: NonNullable<SampleList["options"]> }) {
  const [s, act] = useActionState<StockFormState, FormData>(sampleAction, {});
  // Kept here: a refusal must not empty what was chosen (React resets the form after every answer).
  const [batch, setBatch] = useState("");
  const [usedBy, setUsedBy] = useState("");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const unit = options.batches.find((b) => `${b.batch_id}:${b.depot_id}` === batch)?.item.unit;
  return (
    <FormSheet label="Catat Sampel" note="Tester atau sachet yang dipakai atau diberikan. Obat tidak boleh menjadi sampel." icon={<Plus aria-hidden="true" />} prominent answer={s}>{(key, fresh) => (
      <form action={act} aria-label="Catat sampel" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <Field label="Produk">{(c) => (
          <FormCombobox {...c} name="batch" required value={batch} onValueChange={setBatch} searchPlaceholder="Cari produk…">
            <option value="" disabled>Pilih produk</option>
            {options.batches.map((b) => <option key={`${b.batch_id}:${b.depot_id}`} value={`${b.batch_id}:${b.depot_id}`}>{`${b.item.name}, batch ${b.batch_no}, ${b.depot}, sisa ${b.held} ${b.item.unit}, kedaluwarsa ${date(b.expiry)}`}</option>)}
          </FormCombobox>
        )}</Field>
        <Field label={unit ? `Jumlah (${unit})` : "Jumlah"}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="quantity" required placeholder="Contoh: 1" defaultValue={quantity} onChange={(e) => setQuantity(e.target.value)} />}</Field>
        <Field label="Dipakai oleh">{(c) => (
          <FormCombobox {...c} name="used_by" required value={usedBy} onValueChange={setUsedBy} searchPlaceholder="Cari staf…">
            <option value="" disabled>Pilih staf</option>
            {options.staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormCombobox>
        )}</Field>
        <Field label="Keterangan" optional>{(c) => <input {...c} name="note" maxLength={300} defaultValue={note} onChange={(e) => setNote(e.target.value)} placeholder="Contoh: tester meja depan" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
