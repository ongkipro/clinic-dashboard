"use client";
// Catat Sampel (P03): the product, how much, and who used it. A medicine is never in the list.
import { RefreshCw, Plus, Trash2 } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { SampleList, Tester } from "../../../../modules/inventory/samples";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { sampleAction, testerCloseAction, testerSwapAction, type StockFormState } from "../actions";
import { date } from "../labels";

export function SampleForm({ ctx, options }: { ctx: RenderedContext; options: NonNullable<SampleList["options"]> }) {
  const [s, act] = useActionState<StockFormState, FormData>(sampleAction, {});
  // Kept here: a refusal must not empty what was chosen (React resets the form after every answer).
  const [batch, setBatch] = useState("");
  const [usedBy, setUsedBy] = useState("");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [kind, setKind] = useState("sachet");
  const unit = options.batches.find((b) => `${b.batch_id}:${b.depot_id}` === batch)?.item.unit;
  return (
    <FormSheet label="Catat Sampel" note="Tester atau sachet yang dipakai atau diberikan. Obat tidak boleh menjadi sampel." icon={<Plus aria-hidden="true" />} prominent answer={s}>{(key, fresh) => (
      <form action={act} aria-label="Catat sampel" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <Field label="Jenis" help={kind === "tester" ? "Satu kemasan dibuka hari ini. Batas pakainya dihitung dari Tahan setelah dibuka di Data Item." : undefined}>{() => <FormSegmented name="kind" aria-label="Jenis sampel" value={kind} onValueChange={setKind} options={[{ value: "sachet", label: "Dipakai atau diberikan" }, { value: "tester", label: "Tester di meja" }]} />}</Field>
        <Field label="Produk">{(c) => (
          <FormCombobox {...c} name="batch" required value={batch} onValueChange={setBatch} searchPlaceholder="Cari produk…">
            <option value="" disabled>Pilih produk</option>
            {options.batches.map((b) => <option key={`${b.batch_id}:${b.depot_id}`} value={`${b.batch_id}:${b.depot_id}`}>{`${b.item.name}, batch ${b.batch_no}, ${b.depot}, sisa ${b.held} ${b.item.unit}, kedaluwarsa ${date(b.expiry)}`}</option>)}
          </FormCombobox>
        )}</Field>
        {kind === "sachet" && <Field label={unit ? `Jumlah (${unit})` : "Jumlah"}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="quantity" required placeholder="Contoh: 1" defaultValue={quantity} onChange={(e) => setQuantity(e.target.value)} />}</Field>}
        <Field label={kind === "tester" ? "Dibuka oleh" : "Dipakai oleh"}>{(c) => (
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
/** Ganti Tester: the new one comes from stock and the old one is closed with it; or the tester is only taken away. */
export function TesterActions({ ctx, tester: t, options }: { ctx: RenderedContext; tester: Tester; options: NonNullable<SampleList["options"]> }) {
  const batches = options.batches.filter((b) => b.item.stock_item_id === t.item_id);
  const initBatch = batches[0] ? `${batches[0].batch_id}:${batches[0].depot_id}` : "";
  const initUsedBy = options.staff.some((x) => x.id === t.used_by) ? t.used_by : "";
  const initNote = t.note ?? "";
  const [picked, setBatch] = useState(initBatch);
  const batch = batches.some((b) => `${b.batch_id}:${b.depot_id}` === picked) ? picked : initBatch; // the stock moved while the page stood open
  const [usedBy, setUsedBy] = useState(initUsedBy);
  const [note, setNote] = useState(initNote);
  const [reason, setReason] = useState("");
  const [s, act] = useActionState<StockFormState, FormData>(async (p, f) => {
    const r = await testerSwapAction(p, f);
    if (r.ok) { setBatch(initBatch); setUsedBy(initUsedBy); setNote(initNote); }
    return r;
  }, {});
  const [c, close] = useActionState<StockFormState, FormData>(async (p, f) => {
    const r = await testerCloseAction(p, f);
    if (r.ok) setReason("");
    return r;
  }, {});
  return (
    <span className="flex min-w-0 flex-wrap justify-end gap-2">
      <FormSheet label="Ganti Tester" buttonLabel={`Ganti tester ${t.item.name}`} button="Ganti Tester" icon={<RefreshCw aria-hidden="true" />} answer={s} note={`${t.item.name}, dibuka ${date(t.opened_on)}. Yang lama dibuang, satu kemasan baru keluar dari stok.`}>{(key, fresh) => (
        <form action={act} aria-label={`Ganti tester ${t.item.name}`} className="grid min-w-0 gap-3">
          <ContextFields ctx={ctx} />{key}<input type="hidden" name="tester" value={t.id} />
          {batches.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Tidak ada stok layak pakai di apotek atau gudang cabang ini. Buang dulu tester lamanya.</p> : <>
            <Field label="Batch baru">{(f) => <FormCombobox {...f} name="batch" required value={batch} onValueChange={setBatch} searchPlaceholder="Cari batch…">{batches.map((b) => <option key={`${b.batch_id}:${b.depot_id}`} value={`${b.batch_id}:${b.depot_id}`}>{`Batch ${b.batch_no}, ${b.depot}, sisa ${b.held} ${b.item.unit}, kedaluwarsa ${date(b.expiry)}`}</option>)}</FormCombobox>}</Field>
            <Field label="Dibuka oleh">{(f) => <FormCombobox {...f} name="used_by" required value={usedBy} onValueChange={setUsedBy} searchPlaceholder="Cari staf…"><option value="" disabled>Pilih staf</option>{options.staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormCombobox>}</Field>
            <Field label="Keterangan" optional>{(f) => <input {...f} name="note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Contoh: tester meja depan" className={FIELD_INPUT} />}</Field>
          </>}
          {fresh && <FormNotice answer={s} />}
          {batches.length > 0 && <SheetButtons save="Ganti" />}
        </form>
      )}</FormSheet>
      <FormSheet label="Buang Tester" buttonLabel={`Buang tester ${t.item.name}`} button="Buang" icon={<Trash2 aria-hidden="true" />} answer={c} note={`${t.item.name} tidak dipakai lagi dan tidak diganti.`}>{(key, fresh) => (
        <form action={close} aria-label={`Buang tester ${t.item.name}`} className="grid min-w-0 gap-3">
          <ContextFields ctx={ctx} />{key}<input type="hidden" name="tester" value={t.id} />
          <Field label="Alasan">{(f) => <input {...f} name="reason" required minLength={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: habis, kotor" className={FIELD_INPUT} />}</Field>
          {fresh && <FormNotice answer={c} />}<SheetButtons save="Buang" />
        </form>
      )}</FormSheet>
    </span>
  );
}
