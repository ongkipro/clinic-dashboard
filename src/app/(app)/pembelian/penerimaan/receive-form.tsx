"use client";
// Terima Barang (UX-52; N09, STOCK-33): against a PO (its open lines, no price), without one (items chosen here, with their price), or the
// receipt purchasing prepared, which the pharmacist confirms. One item may come in several batches. `facts` is what the medicine rules of the
// branch ask (0234): while they do not hold yet, the check is offered and nothing is required.
import { Gift, Plus, X } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import { formatQtyId } from "../../../../modules/import/sheet";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { COSMETIC_INJECTED } from "../../../../modules/inventory/cosmetic-number";
import type { ReceivingFacts } from "../../../../modules/purchasing/rules/rules";
import { type BuyFormState, receiveAction } from "../actions";
import { BranchField, FORM, FormEnd, stay } from "../form-parts";
import { date, daysTo } from "../labels";

export const MAX_ROWS = 50; // receiveAction reads 50
export type ReceiveLine = { item: string; name: string; unit: string; open?: number; got?: number; batch?: string; expiry?: string; quantity?: string; bonus?: boolean }; // bonus (0527): free with the PO
type RowState = ReceiveLine & { uid: number; slot: number; fixed: boolean; extra: boolean; after?: BuyFormState };
type Opt = { id: string; name: string };

export function ReceiveForm({ ctx, branch, role, supplier, suppliers = [], po, own = false, draft, lines, items = [], facts, note, mismatch, back }: {
  ctx: RenderedContext; branch: string | null; role: string; supplier?: string; suppliers?: Opt[]; po?: string;
  own?: boolean; // the reader made this PO
  draft?: string; lines?: ReceiveLine[]; items?: (Opt & { unit: string })[]; facts: ReceivingFacts; note?: string | null; mismatch?: string | null; back: string;
}) {
  const [s, act] = useActionState<BuyFormState, FormData>(receiveAction, {});
  const [sup, setSup] = useState(supplier ?? "");
  const [rows, setRows] = useState<RowState[]>(() => (lines ?? [{ item: "", name: "", unit: "" }]).map((l, i) => ({ ...l, uid: i, slot: i, fixed: !!lines, extra: false })));
  const set = (uid: number, x: Partial<RowState>) => setRows((all) => all.map((r) => (r.uid === uid ? { ...r, ...x } : r)));
  const free = Array.from({ length: MAX_ROWS }, (_, i) => i).find((i) => !rows.some((r) => r.slot === i));
  // `after`: the answer a row was added under, so a refusal of the row that had its slot before is not this row's
  const add = (x: Partial<RowState>, at = rows.length) => {
    if (free === undefined) return;
    const row: RowState = { item: "", name: "", unit: "", fixed: false, extra: false, ...x, uid: Math.max(0, ...rows.map((r) => r.uid)) + 1, slot: free, after: s };
    setRows([...rows.slice(0, at), row, ...rows.slice(at)]);
  };
  const medicine = rows.some((r) => facts.medicine.includes(r.item));
  const cold = rows.some((r) => facts.cold.includes(r.item));
  const strict = facts.rules_on && medicine;
  const prepares = role === "purchasing" && facts.rules_on && (medicine || own);
  const err = s.fields ?? {};
  const bonus = { bonus: true, extra: true, open: undefined, got: undefined };
  return (
    <form action={act} onReset={stay} aria-label="Terima barang" className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><BranchField branch={branch} />
      {po && <input type="hidden" name="po" value={po} />}{draft && <input type="hidden" name="draft" value={draft} />}
      {supplier && <input type="hidden" name="supplier" value={supplier} />}
      {prepares && <p role="note" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-foreground">
        {medicine ? "Penerimaan ini berisi obat. Isian Anda disiapkan dulu, lalu Apoteker cabang ini memeriksa dan mengonfirmasinya sebelum masuk stok." : "Anda yang membuat PO ini, jadi rekan lain yang menerima barangnya. Isian Anda disiapkan untuk Apoteker cabang ini."}
      </p>}
      {role === "pharmacist" && strict && !facts.confirmer && <p role="note" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-foreground">
        Anda belum dapat mengonfirmasi obat di cabang ini. Perlu SIPA yang masih berlaku, atau surat pelimpahan dari Apoteker.
      </p>}
      <FormColumns side={
      <FormSection title="Pemeriksaan singkat" stacked description="Terima hanya barang yang cocok. Yang kurang, rusak, atau salah kirim jangan dimasukkan ke jumlah.">
        <label className="flex min-h-[var(--target)] min-w-0 items-start gap-3 text-sm">
          <input type="checkbox" name="checked" className="mt-0.5 size-5 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{`Nama barang, nomor izin edar, jumlah, batch, kedaluwarsa, dan kondisi kemasan sudah dicocokkan dengan surat jalan${po ? " dan PO" : ""}.${strict ? "" : " (opsional)"}`}</span>
        </label>
        {cold && <Field label="Suhu saat datang (°C)" optional={!strict} error={err.temperature} className="min-[700px]:max-w-80" help="Untuk barang yang disimpan dingin.">{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="temperature" placeholder="Contoh: 4,5" />}</Field>}
        <Field label="Yang tidak cocok" optional error={err.mismatch} help="Untuk disampaikan ke pemasok.">{(c) => <textarea {...c} name="mismatch" maxLength={500} rows={2} defaultValue={mismatch ?? ""} placeholder="Contoh: di surat jalan 20, yang datang 18" className={FIELD_TEXTAREA} />}</Field>
      </FormSection>
      }>
      <FormSection title={supplier ? "Surat jalan" : "Asal barang"} description={supplier ? "Lembar yang datang bersama barangnya." : "Siapa yang mengirim barang ini, dan nomor lembar yang datang bersamanya."}>
        {!supplier && (
          <Field label="Pemasok" error={err.supplier}>{(c) => (
            <FormCombobox {...c} name="supplier" required value={sup} onChange={(e) => setSup(e.target.value)} searchPlaceholder="Cari pemasok…">
              <option value="" disabled>Pilih pemasok</option>
              {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          )}</Field>
        )}
        <Field label="Nomor surat jalan" help="Kosongkan hanya bila barang datang tanpa surat jalan.">{(c) => <input {...c} name="note" maxLength={40} defaultValue={note ?? ""} placeholder="Contoh: SJ-2026-001" className={FIELD_INPUT} />}</Field>
      </FormSection>
      <FormSection title="Barang yang diterima" stacked description={po ? "Kosongkan jumlah untuk barang yang belum datang. Bila satu barang datang dalam beberapa batch, tambahkan barisnya." : "Satu baris untuk satu batch."}>
        {rows.map((r, at) => {
          const e = s === r.after ? {} : err;
          const i = r.slot;
          const unit = r.unit || items.find((x) => x.id === r.item)?.unit || "";
          const left = r.expiry && /^\d{4}-\d{2}-\d{2}$/.test(r.expiry) ? daysTo(facts.today, r.expiry) : null;
          const ends = facts.codes?.until[r.item];
          const until = ends ? daysTo(facts.today, ends) : null; // 0388: it warns, nothing is refused
          return (
            <fieldset key={r.uid} className="m-0 grid min-w-0 gap-4 border-0 border-t border-border p-0 pt-4 first-of-type:border-t-0 first-of-type:pt-0">
              <legend className={r.fixed ? "float-left w-full text-sm font-medium [overflow-wrap:anywhere]" : "sr-only"}>
                {r.fixed ? `${r.name}${r.bonus ? ", bonus" : r.extra ? ", batch lain" : r.open !== undefined ? ` · sisa PO ${formatQtyId(r.open)} ${unit}${r.got ? `, sudah diterima ${formatQtyId(r.got)} ${unit}` : ""}` : ""}` : r.bonus ? `Barang bonus ${at + 1}` : `Barang ${at + 1}`}
              </legend>
              {r.bonus && <input type="hidden" name={`bonus:${i}`} value="1" />}
              {r.fixed ? <input type="hidden" name={`item:${i}`} value={r.item} /> : (
                <Field label={r.bonus ? "Barang bonus" : "Item"} error={e[`item:${i}`]}>{(c) => (
                  <FormCombobox {...c} name={`item:${i}`} value={r.item} onChange={(ev) => set(r.uid, { item: ev.target.value })} searchPlaceholder="Cari nama atau pindai barcode…">
                    <option value="" disabled>Pilih item</option>
                    {items.map((x) => <option key={x.id} value={x.id} data-keywords={facts.codes?.barcode[x.id]}>{`${x.name} (${x.unit})`}</option>)}
                  </FormCombobox>
                )}</Field>
              )}
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-3">
                <Field label="Nomor batch" error={e[`batch:${i}`]}>{(c) => <FormInput {...c} lock="batch" name={`batch:${i}`} defaultValue={r.batch ?? ""} placeholder="Contoh: B260401" />}</Field>
                <Field label="Kedaluwarsa" error={e[`expiry:${i}`]} help={left !== null && left > 0 && left <= facts.near_days ? <span className="text-warning">{`Kedaluwarsa ${formatQtyId(left)} hari lagi. Terima hanya bila cepat habis dipakai.`}</span>
                  : left !== null && left <= 0 ? <span className="text-destructive">Sudah kedaluwarsa, tidak dapat diterima.</span> : "Hanya bulan? Isi tanggal terakhir bulan itu."}>
                  {(c) => <FormDatePicker {...c} name={`expiry:${i}`} value={r.expiry ?? ""} onValueChange={(v) => set(r.uid, { expiry: v })} />}</Field>
                <Field label="Jumlah diterima" error={e[`qty:${i}`]} help={unit ? `Dalam ${unit}.` : undefined}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name={`qty:${i}`} defaultValue={r.quantity ?? ""} placeholder="1.000 atau 2,5" />}</Field>
              </div>
              {!po && !draft && <Field label="Harga satuan (Rp)" help="Bila pemasok menagih PPN, tulis harga termasuk PPN." error={e[`cost:${i}`]} className="min-[700px]:max-w-80">{(c) => <FormInput {...c} lock="digits" preview="rupiah" name={`cost:${i}`} placeholder="Contoh: 75.000" />}</Field>}
              {r.bonus && <p role="note" className="m-0 text-sm text-muted-foreground">Masuk stok tanpa harga, tidak mengurangi sisa PO, dan tidak ditagih.</p>}
              {until !== null && until <= 90 && <p role="note" className={`m-0 text-sm [overflow-wrap:anywhere] ${until < 0 ? "text-destructive" : "text-warning"}`}>{until < 0
                ? `Izin edar produk ini berakhir ${date(ends!)}. Cek dulu di cekbpom apakah sudah diperpanjang sebelum menerimanya.` : `Izin edar produk ini berlaku sampai ${date(ends!)}. Pastikan terjual sebelum tanggal itu.`}</p>}
              {facts.never?.includes(r.item) && <p role="note" className="m-0 text-sm text-destructive [overflow-wrap:anywhere]">{COSMETIC_INJECTED}</p>}
              <div className="flex min-w-0 flex-wrap gap-2 empty:hidden">
                {r.item && free !== undefined && <Button type="button" variant="outline" size="sm" onClick={() => add({ item: r.item, name: r.name, unit: r.unit, fixed: r.fixed, extra: true, bonus: r.bonus }, at + 1)}><Plus aria-hidden="true" />Tambah Batch</Button>}
                {po && r.item && !r.bonus && free !== undefined && <Button type="button" variant="outline" size="sm" onClick={() => add({ item: r.item, name: r.name, unit: r.unit, fixed: r.fixed, ...bonus }, at + 1)}><Gift aria-hidden="true" />Tambah Bonus</Button>}
                {(r.extra || !r.fixed) && rows.length > 1 && <Button type="button" variant="ghost" size="sm" aria-label={`Hapus barang ${at + 1}`} onClick={() => setRows(rows.filter((x) => x.uid !== r.uid))}><X aria-hidden="true" />Hapus</Button>}
              </div>
            </fieldset>
          );
        })}
        {po && free !== undefined && <Button type="button" variant="outline" onClick={() => add(bonus)} className="justify-self-start"><Gift aria-hidden="true" />Bonus Barang Lain</Button>}
        {!lines && free !== undefined && <Button type="button" variant="outline" onClick={() => add({})} className="justify-self-start"><Plus aria-hidden="true" />Tambah Barang</Button>}
      </FormSection>
      </FormColumns>
      <FormEnd answer={s} back={back}><SubmitButton>{draft ? "Konfirmasi Penerimaan" : prepares ? "Siapkan untuk Apoteker" : "Simpan Penerimaan"}</SubmitButton></FormEnd>
    </form>
  );
}
