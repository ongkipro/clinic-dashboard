"use client";
// Stok forms (UX-11; T-060). Every write form posts its rendered context (HYG-009 B2-1) and a fresh idempotency key
// (remounted after every answer: n). Terima Stok, Atur Min/Target, Hitung Stok and Catat Pemusnahan open in the shared sheet; what
// belongs to one batch, one vial or the item's mark opens in place (Sheet) and stays mounted, so its result shows.
import { ClipboardCheck, PackagePlus } from "lucide-react";
import Link from "next/link";
import { useActionState, useId, useLayoutEffect, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { DrawerClose, DrawerFooter } from "../../../components/ui/drawer";
import { SubmitButton } from "../../../components/ui/submit-button";
import { FormNotice } from "../../../components/ui/form-notice";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  cancelCountAction, disposeAction, disposeVialAction, holdAction, levelAction, openVialAction, receiveAction, saveItemAction, retireSpecialAction, setClassAction, specialAction, startCountAction, submitCountAction,
  type StockFormState,
} from "./actions";
import { CLASS_LABEL, STORAGE_LABEL, qty } from "./labels";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { Field } from "../../../components/ui/field";
import { FileInput } from "../../../components/ui/file-input";
import { FIELD_HINT, FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { useAnnounce } from "../../../components/ui/announcer";
import { ConfirmSubmit } from "../kasir/confirm";
import { FormColumns, FormFoot, FormRow, FormSection } from "../../../components/templates/form-page";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { Key } from "../../../components/ui/form-key";
import { FORM, FormEnd, stay } from "../pembelian/form-parts";
import { COSMETIC_INJECTED, COSMETIC_NUMBER } from "../../../modules/inventory/cosmetic-number";
import { formatQtyId, inPieces, qtyFits } from "../../../modules/import/sheet";
import { ItemMarks, ItemNumber, ItemPack, type ItemExtra } from "./item/extras";
import { FindBox, findByCode } from "./opname/find";
import { LetterFields } from "./penarikan/letter";
import { ReachNote } from "./penarikan/reach";
import type { RecallReach } from "../../../modules/inventory/recall";

const GRID2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2";
const CHECK = "flex min-h-[var(--target)] items-center gap-3 text-sm";

// A sheet: a plain button that opens the form in place; kept open once used.
function Sheet({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!open) return <Button type="button" variant="outline" onClick={() => setOpen(true)} className="justify-self-start">{label}</Button>;
  return <div className="grid min-w-0 gap-3 rounded-[var(--radius-field)] border border-border bg-muted/35 p-4">{children}</div>;
}

export type ItemFormValue = {
  id?: string; name?: string; unit: string; vial_size: number | null; opened_use_hours: number | null; storage: string; registration_no: string | null; high_value: boolean; active: boolean;
  material_class?: string; opened_use_source?: string | null; keep_open_months?: number | null;
} & ItemExtra;
export function ItemForm({ ctx, options, value, unitLocked = false, pick = "", levels = [] }: {
  levels?: { id: string; name: string }[]; // a new item: the branches whose minimum this person may set at once (AU-goods-6)
  ctx: RenderedContext; options?: { catalog_item_id: string; name: string; code: string }[]; value?: ItemFormValue; unitLocked?: boolean; pick?: string;
}) {
  const [s, act] = useActionState<StockFormState, FormData>(saveItemAction, {});
  const v = value;
  const [catalog, setCatalog] = useState(pick);
  const [storage, setStorage] = useState(v?.storage ?? "ruang");
  const [toxin, setToxin] = useState(v?.toxin ?? false);
  const [number, setNumber] = useState(v?.registration_no ?? "");
  const [size, setSize] = useState(formatQtyId(v?.vial_size));
  const [hours, setHours] = useState(v?.keep_open_months && v.opened_use_hours === Math.min(8760, v.keep_open_months * 730) ? "" : String(v?.opened_use_hours ?? "")); // hours that follow from the months (hoursOf) are not typed
  // P10 holds for an item marked Toksin; a name that says so without the mark would pass any number of hours
  const unmarked = !toxin && /to[kx]sin|botulin/i.test(v?.name ?? options?.find((o) => o.catalog_item_id === catalog)?.name ?? "");
  // Nothing to choose: the page says what to do.
  if (options?.length === 0) return null;
  const basic = (
    <>
      <Field label="Satuan pakai" help={unitLocked ? "Tidak dapat diubah lagi, karena item sudah punya batch, batas stok, atau hitungan." : "Satuan saat barang dipakai. Tidak dapat diubah setelah ada stok."}>{(c) => (
        <input {...c} name="unit" required maxLength={12} defaultValue={v?.unit ?? ""} placeholder="Contoh: ml, U, pcs" className={FIELD_INPUT} readOnly={unitLocked} aria-readonly={unitLocked || undefined} />
      )}</Field>
      <Field label="Suhu simpan">{(c) => (
        <FormSelect {...c} name="storage" value={storage} onValueChange={setStorage}>
          {Object.entries(STORAGE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </FormSelect>
      )}</Field>
      <Field label="Nomor izin edar (BPOM/KFA)" optional help={COSMETIC_NUMBER.test(number) && (toxin || size) ? <span className="text-destructive">{COSMETIC_INJECTED}</span> : undefined}>{(c) => <FormInput {...c} lock="uppercaseCode" name="registration_no" maxLength={40} onChange={(e) => setNumber(e.target.value)} defaultValue={v?.registration_no ?? ""} placeholder="Contoh: NA18240100001" />}</Field>
      <ItemNumber value={v} typed={s.values} />
      <Field label="Tahan setelah dibuka (bulan)" optional help="Tertulis di kemasan. Muncul di etiket pasien dan menghitung batas pakai tester.">{(c) => <FormInput {...c} lock="digits" maxLength={2} name="keep_open_months" defaultValue={s.values?.keep_open_months ?? v?.keep_open_months ?? ""} placeholder="Contoh: 6" />}</Field>
    </>
  );
  const vial = (
    <>
      <Field label="Ukuran vial (satuan pakai)">{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="vial_size" onChange={(e) => setSize(e.target.value)} defaultValue={formatQtyId(v?.vial_size)} placeholder="Contoh: 100 atau 0,5" />}</Field>
      <Field label="Batas pakai setelah dibuka (jam)" help={unmarked ? <span className="text-warning">Namanya toksin tetapi belum dicentang Toksin. Centang supaya batas pakainya dijaga: paling lama 24 jam.</span> : "Untuk vial atau pot yang dibuka di ruang. Bila kosong, dihitung dari Tahan setelah dibuka."}>{(c) => <FormInput {...c} lock="digits" name="opened_use_hours" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Contoh: 24" />}</Field>
      {/* P10: a toxin longer than four hours names its leaflet; other vials follow the leaflet without a proposal */}
      {(toxin || v?.opened_use_source) && <Field label="Sumber batas pakai" optional={!(toxin && Number(hours) > 4)} help="Toksin: 4 jam di kulkas 2 sampai 8°C. Lebih lama, paling lama 24 jam, hanya bila brosur di kemasan menyebutnya. Diisi apoteker.">{(c) => (
        <FormInput {...c} lock="none" name="opened_use_source" maxLength={200} required={toxin && Number(hours) > 4 && hours !== String(v?.opened_use_hours ?? "")} defaultValue={s.values?.opened_use_source ?? v?.opened_use_source ?? ""} placeholder="Contoh: brosur merek X, Maret 2026" />
      )}</Field>}
    </>
  );
  const marked = (on: boolean) => { setToxin(on); if (on && !v && !hours) setHours("4"); };
  const high = <ItemMarks value={v} typed={s.values} onToxin={marked} />;
  const hidden = <><ContextFields ctx={ctx} /><Key key={s.n ?? 0} /></>;
  if (v) {
    return (
      <form action={act} onReset={stay} aria-label="Ubah item" className="grid min-w-0 gap-4">
        {hidden}{v.id && <input type="hidden" name="item" value={v.id} />}
        <div className={GRID2}>{basic}<ItemPack value={v} typed={s.values} />{vial}</div>
        <div className="flex min-w-0 flex-wrap gap-x-6 gap-y-3">
          {high}
          <label className={CHECK}><input type="checkbox" name="active" defaultChecked={v.active} className="size-5" /> Aktif</label>
        </div>
        <FormNotice answer={s} />
        {/* H-12: on /stok/item/[id] "Terima Stok" is the one tinted action, so saving the item's data is a section save (outline). */}
        <FormFoot><SubmitButton variant="outline">Simpan Item</SubmitButton></FormFoot>
      </form>
    );
  }
  return (
    <form action={act} onReset={stay} aria-label="Tambah item" className={FORM}>
      {hidden}
      <FormColumns side={<FormSection title="Khusus vial" stacked description="Kosongkan untuk barang yang bukan vial.">{vial}</FormSection>}>
      <FormSection title="Data barang" description="Barang harus sudah ada di Katalog.">
        <Field label="Item katalog" help="Hanya bahan dan produk Katalog yang belum ada di Master Item.">{(c) => (
          <FormCombobox {...c} name="catalog_item" required value={catalog} onValueChange={setCatalog} searchPlaceholder="Cari item katalog…">
            <option value="" disabled>Pilih bahan atau produk</option>
            {(options ?? []).map((o) => <option key={o.catalog_item_id} value={o.catalog_item_id}>{`${o.name} (${o.code})`}</option>)}
          </FormCombobox>
        )}</Field>
        {basic}
        <ItemPack typed={s.values} />
        {levels.length > 0 && <>
          {levels.map((b) => <input key={b.id} type="hidden" name="level_branch" value={b.id} />)}
          <Field label="Minimum" optional help={`Item ditandai Rendah di bawah jumlah ini. ${levels.length > 1 ? `Berlaku di ${levels.length} cabang, dan dapat dibedakan per cabang di halaman itemnya.` : `Berlaku di ${levels[0].name}.`}`}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="min" defaultValue={s.values?.min ?? ""} placeholder="Contoh: 5 atau 2,5" />}</Field>
          <Field label="Target" optional help="Jumlah yang ingin selalu tersedia. Bila kosong, sama dengan minimum.">{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="target" defaultValue={s.values?.target ?? ""} placeholder="Contoh: 20" />}</Field>
        </>}
        <FormRow label="Hitung stok">{high}</FormRow>
      </FormSection>
      </FormColumns>
      <FormEnd answer={s} back="/stok/item"><SubmitButton>Tambah Item</SubmitButton></FormEnd>
    </form>
  );
}

// DEC-145 (4) (BILL-34): a Penerimaan names its supplier and unit cost and is recorded as a direct supplier receipt
// (Dr persediaan / Cr GRNI, cleared by the supplier invoice); only Stok awal is received without a supplier.
export function ReceiveForm({ ctx, item, branch, unit: base, pack, suppliers }: {
  ctx: RenderedContext; item: string; branch: string; unit: string; pack?: { unit: string; size: number }; suppliers: { id: string; name: string }[];
}) {
  const [s, act] = useActionState<StockFormState, FormData>(receiveAction, {});
  const [reason, setReason] = useState<"penerimaan" | "stok_awal">("penerimaan");
  const [per, setPer] = useState("");
  const unit = pack && per === "pack" ? pack.unit : base;
  return (
    <FormSheet label="Terima Stok" icon={<PackagePlus aria-hidden="true" />} note="Satu batch, satu penerimaan. Stok langsung bertambah di cabang ini." prominent answer={s}>{(key, fresh) => (
      <form action={act} key={`r${s.n ?? 0}`} aria-label="Terima stok" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="item" value={item} /><input type="hidden" name="branch" value={branch} />
        <div className={GRID2}>
          <Field label="Asal">{(c) => (
            <FormSelect {...c} name="reason" value={reason} onChange={(e) => setReason(e.target.value === "stok_awal" ? "stok_awal" : "penerimaan")}>
              <option value="penerimaan">Penerimaan dari pemasok</option><option value="stok_awal">Stok awal</option>
            </FormSelect>
          )}</Field>
          {reason === "penerimaan" && (
            <Field label="Pemasok" help={suppliers.length === 0 ? "Belum ada pemasok aktif. Tambahkan dulu di Pembelian › Pemasok." : undefined}>{(c) => (
              <FormCombobox {...c} name="supplier" required requiredMessage="Pilih pemasok. Untuk stok awal, ubah Asal menjadi Stok awal." defaultValue={s.values?.supplier ?? ""} searchPlaceholder="Cari pemasok…">
                <option value="" disabled>Pilih pemasok</option>
                {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </FormCombobox>
            )}</Field>
          )}
          <Field label="Nomor batch">{(c) => <FormInput {...c} lock="batch" name="batch_no" required maxLength={40} defaultValue={s.values?.batch_no} placeholder="Contoh: B260401" />}</Field>
          <Field label="Kedaluwarsa" help="Hanya bulan? Isi tanggal terakhir bulan itu.">{(c) => <FormDatePicker {...c} name="expiry" required defaultValue={s.values?.expiry} />}</Field>
          {pack && <Field label="Diisi dalam" help={`1 ${pack.unit} = ${formatQtyId(pack.size)} ${base}. Stok dicatat dalam ${base}.`}>{(c) => (
            <FormSelect {...c} name="per" value={per} onValueChange={setPer}><option value="">{base}</option><option value="pack">{`${pack.unit} (isi ${formatQtyId(pack.size)} ${base})`}</option></FormSelect>
          )}</Field>}
          <Field label={`Jumlah (${unit})`}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="quantity" required defaultValue={s.values?.quantity} placeholder="Contoh: 1.000 atau 2,5" />}</Field>
          {/* HYG-AUDIT-46: Stok awal is valued too (opening stock at its unit cost, 11), so the price is asked for both origins. */}
          <Field label={`Harga satuan per ${unit} (Rp)`} help={reason === "stok_awal" ? "Harga beli barangnya. Dipakai untuk menghitung nilai stok." : undefined}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="unit_cost" required defaultValue={s.values?.unit_cost} placeholder="Contoh: 75.000" />}</Field>
          {reason === "penerimaan" && (
            <Field label="Nomor surat jalan (opsional)">{(c) => <FormInput {...c} lock="none" name="note" maxLength={40} defaultValue={s.values?.note} placeholder="Contoh: SJ-2026-001" />}</Field>
          )}
        </div>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Terima" />
      </form>
    )}</FormSheet>
  );
}

export function LevelForm({ ctx, item, branch, min, target, unit }: { ctx: RenderedContext; item: string; branch: string; min: number | null; target: number | null; unit: string }) {
  const [s, act] = useActionState<StockFormState, FormData>(levelAction, {});
  return (
    <FormSheet label="Atur Min/Target" note="Item ditandai Rendah bila stok layak pakai di bawah minimum. Target adalah jumlah yang ingin selalu tersedia." answer={s}>{(key, fresh) => (
      <form action={act} key={`l${s.n ?? 0}`} aria-label="Atur batas stok" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="item" value={item} /><input type="hidden" name="branch" value={branch} />
        <div className={GRID2}>
          <Field label={`Minimum (${unit})`}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="min" required defaultValue={s.values?.min ?? formatQtyId(min)} placeholder="Contoh: 5 atau 2,5" />}</Field>
          <Field label={`Target (${unit})`}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="target" required defaultValue={s.values?.target ?? formatQtyId(target)} placeholder="Contoh: 1.000" />}</Field>
        </div>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Batas" />
      </form>
    )}</FormSheet>
  );
}

// The forms stay mounted when the batch changes (a vial opened, a hold set, a recall): the result stays on screen
// (T-054 lesson); only the buttons follow the new state.
// T-065 (PR-18): every hold and release asks for the reason.
const HOLD_REASON = { quarantined: "Alasan karantina", temperature_excursion: "Catatan suhu menyimpang", recalled: "Alasan penarikan", active: "Alasan pelepasan" } as const;
const HOLD_SUBMIT = { quarantined: "Karantina", temperature_excursion: "Tahan Batch", recalled: "Tarik Batch", active: "Lepas Batch" } as const;
// Buka Vial (HYG-AUDIT-46): `openIn` lists the depots holding the batch with no open vial still in use; a choice only when more than one.
type Hold = keyof typeof HOLD_REASON;
const HOLD_STEP: Record<Hold, string> = { quarantined: "Karantina, tunggu diperiksa", temperature_excursion: "Suhu penyimpanan menyimpang", recalled: "Tarik, tidak boleh dipakai lagi", active: "Lepas, boleh dipakai lagi" };
export function BatchActions({ ctx, batch, state, vialItem, canHold, canOpen, openIn, label, left, unit, branch, reach }: {
  ctx: RenderedContext; batch: string; state: string; vialItem: boolean; canHold: boolean; canOpen: boolean; openIn: { id: string; name: string }[]; label: string;
  left: number; unit: string; branch: string; /** 0558: where else the batch lies */ reach?: RecallReach;
}) {
  if (!canHold && !(canOpen && vialItem)) return null;
  return (
    <div className="flex min-w-0 max-w-72 flex-wrap items-center gap-2 empty:hidden">
      {canOpen && vialItem && <OpenVial ctx={ctx} batch={batch} label={label} depots={state === "active" ? openIn : []} />}
      {canHold && <HoldForm ctx={ctx} batch={batch} state={state} label={label} left={left} unit={unit} branch={branch} reach={reach} />}
    </div>
  );
}
// One place: one press. Several: the sheet asks which.
function OpenVial({ ctx, batch, label, depots }: { ctx: RenderedContext; batch: string; label: string; depots: { id: string; name: string }[] }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(openVialAction, {});
  if (depots.length > 1) return (
    <FormSheet label="Buka Vial" buttonLabel={`Buka Vial batch ${label}`} note={`Batch ${label}. Batas pakainya dihitung sejak vial dibuka.`} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={`Buka vial ${label}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="batch" value={batch} />
        <Field label="Buka vial di depot">{(c) => <FormSelect {...c} name="depot" defaultValue={depots[0].id}>{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect>}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Buka Vial" />
      </form>
    )}</FormSheet>
  );
  return (
    <form action={act} key={s.n ?? 0} aria-label={`Buka vial ${label}`} className="grid min-w-0 gap-2 empty:hidden">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="batch" value={batch} />
      {depots.length === 1 && <input type="hidden" name="depot" value={depots[0].id} />}
      <FormNotice answer={s} />
      {depots.length === 1 && <Button type="submit" variant="outline" aria-disabled={pending} className="justify-self-start">Buka Vial</Button>}
    </form>
  );
}
// One button per batch (AU-goods-8); pressed, the sheet asks which of the steps that fit the state.
function HoldForm({ ctx, batch, state, label, left, unit, branch, reach }: { ctx: RenderedContext; batch: string; state: string; label: string; left: number; unit: string; branch: string; reach?: RecallReach }) {
  const [s, act] = useActionState<StockFormState, FormData>(holdAction, {});
  const steps: Hold[] = state === "recalled" ? [] : state !== "active" ? ["active", "recalled"] : left > 0 ? ["quarantined", "temperature_excursion", "recalled"] : ["recalled"]; // nothing left here: only a recall still makes sense, for who received it and for the other branches
  const [picked, setPicked] = useState<Hold>();
  const hold = picked && steps.includes(picked) ? picked : steps[0];
  if (!hold) return s.ok ? <FormNotice answer={s} /> : null;
  const name = state !== "active" ? "Lepas atau Tarik" : steps.length > 1 ? "Tahan atau Tarik" : "Tarik Batch";
  return (
    <FormSheet label={name} buttonLabel={`${name} batch ${label}`} note={`Batch ${label}, sisa ${qty(left, unit)} di ${branch}.`} answer={s}>{(key, fresh) => (
      <form action={act} onReset={stay} aria-label={`Status batch ${label}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="batch" value={batch} /><input type="hidden" name="state" value={hold} />
        {steps.length > 1 && (
          <Field label="Yang dilakukan">{(c) => (
            <FormSelect {...c} value={hold} onValueChange={(x) => setPicked(x as Hold)}>{steps.map((x) => <option key={x} value={x}>{HOLD_STEP[x]}</option>)}</FormSelect>
          )}</Field>
        )}
        <div key={hold} className="grid min-w-0 gap-3">
          <Field label={HOLD_REASON[hold]}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder={`Tulis ${HOLD_REASON[hold].toLowerCase()}`} className={FIELD_INPUT} />}</Field>
          {hold === "recalled" && <ReachNote reach={reach} unit={unit} here={{ branch, quantity: left }} />}
          {hold === "recalled" && <LetterFields today={new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })} />}
          {hold === "active" && <Field label="Catatan suhu atau jawaban pabrik" help="Wajib untuk melepas batch. PDF, PNG, atau JPEG, paling besar 5 MB.">{(c) => <FileInput {...c} name="file" required accept="application/pdf,image/png,image/jpeg" />}</Field>}
        </div>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save={HOLD_SUBMIT[hold]} />
      </form>
    )}</FormSheet>
  );
}

// A started count opens its own page (a redirect, so no answer comes back), while Next keeps this one mounted: it starts afresh once left,
// or the next count would post the used key and open the old count again.
export function StartCountForm(p: { ctx: RenderedContext; items: { id: string; name: string; barcode?: string }[]; depots: { id: string; name: string }[] }) {
  const [n, setN] = useState(0);
  useLayoutEffect(() => () => setN((x) => x + 1), []);
  return <StartCount key={n} {...p} />;
}
function StartCount({ ctx, items, depots }: React.ComponentProps<typeof StartCountForm>) {
  const [s, act] = useActionState<StockFormState, FormData>(startCountAction, {});
  const [depot, setDepot] = useState("");
  return (
    <FormSheet label="Hitung Stok" icon={<ClipboardCheck aria-hidden="true" />} note="Hitung barang di rak, lalu catat jumlahnya per batch." prominent answer={s}>{(key, fresh) => (
      <form action={act} onReset={stay} aria-label="Mulai hitung stok" className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} />{key}
        {/* E2-09: a count can hold only one depot's stock (DEC-071: stock is held per depot). */}
        {depots.length > 1 && (
          <Field label="Depot">{(c) => (
            <FormSelect {...c} name="depot" value={depot} onValueChange={setDepot}>
              <option value="">Semua depot</option>
              {depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </FormSelect>
          )}</Field>
        )}
        <label className="flex min-h-[var(--target)] items-center gap-3 text-sm"><input type="checkbox" name="blind" defaultChecked className="size-5 shrink-0" /> Hitung tanpa melihat angka sistem (disarankan)</label>
        <fieldset className="grid min-w-0 gap-1 border-0 p-0">
          <legend className="mb-1 text-sm font-medium">Item yang dihitung</legend>
          <p className={FIELD_HINT}>Kosongkan untuk menghitung semua item yang punya stok.</p>
          <FindBox label="Cari item atau pindai barcode" find={(text) => {
            const hit = findByCode(items, text);
            const box = hit && document.querySelector<HTMLInputElement>(`input[name="items"][value="${hit.id}"]`);
            if (box) { box.checked = true; box.scrollIntoView({ block: "nearest" }); }
            return box ? `${hit.name} dipilih.` : null;
          }} />
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-4 min-[700px]:grid-cols-2">
            {items.map((i) => (
              <label key={i.id} className="flex min-h-[44px] min-w-0 items-center gap-3 text-sm [overflow-wrap:anywhere]"><input type="checkbox" name="items" value={i.id} className="size-5 shrink-0" />{i.name}</label>
            ))}
          </div>
        </fieldset>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Mulai Hitung" />
      </form>
    )}</FormSheet>
  );
}

// One line of a count: its fields belong to the one form of the page (SubmitCountForm, by its id), so a long count is typed through and saved
// once. `label` names the item, its batch and its depot, so two depots with the same batch are told apart (N08). A count that shows the system
// quantity (`reason`) asks why a line differs.
const COUNT_FORM = "ajukan-hitungan";
export function CountLineFields({ line, counted, unit, label, reason }: { line: string; counted: number | null; unit: string; label: string; reason?: { value: string | null } }) {
  const was = formatQtyId(counted);
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      <input type="hidden" form={COUNT_FORM} name={`t:${line}`} value={label} /><input type="hidden" form={COUNT_FORM} name={`w:${line}`} value={was} />
      <Field label={`Terhitung (${unit})`} className="flex-[1_1_10rem]">{(c) => <FormInput {...c} form={COUNT_FORM} aria-label={`Terhitung (${unit}), ${label}`} lock="none" inputMode="decimal" name={`c:${line}`} defaultValue={was} placeholder={inPieces(unit) ? "Contoh: 40" : "Contoh: 40 atau 2,5"} />}</Field>
      {reason && <input type="hidden" form={COUNT_FORM} name={`m:${line}`} value={reason.value ?? ""} />}
      {reason && <Field label="Alasan bila berbeda" className="flex-[1_1_12rem]">{(c) => <FormInput {...c} form={COUNT_FORM} aria-label={`Alasan bila berbeda, ${label}`} name={`n:${line}`} maxLength={300} defaultValue={reason.value ?? ""} placeholder="Contoh: pecah saat dibuka" />}</Field>}
    </div>
  );
}

// Kept mounted after the count is submitted (open = false) so the answer stays on screen, with the link to where it is followed.
export function SubmitCountForm({ ctx, count, open, closed, follow }: {
  ctx: RenderedContext; count: string; open: boolean; closed: string; follow: { label: string; href: string } | null;
}) {
  const [s, act] = useActionState<StockFormState, FormData>(submitCountAction, {});
  if (!open) {
    return s.ok ? (
      <div className="grid min-w-0 justify-items-start gap-1">
        <FormNotice answer={s} />
        {follow && <Link href={follow.href} className="inline-flex min-h-[var(--target)] items-center font-semibold text-primary no-underline hover:underline">{follow.label}</Link>}
      </div>
    ) : <p className="m-0 text-sm text-muted-foreground">{closed}</p>;
  }
  return (
    <form id={COUNT_FORM} action={act} onReset={stay} aria-label="Ajukan hitungan" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="count" value={count} />
      <Field label="Keterangan" help="Selisih di atas ambang (Pengaturan › Uang & Kasir) menunggu persetujuan Owner atau Manajer.">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} placeholder="Tulis keterangan hasil hitung stok" className={FIELD_INPUT} />}</Field>
      <FormNotice answer={s} />
      <FormFoot><SubmitButton variant="outline" name="do" value="save" formNoValidate>Simpan Dulu</SubmitButton><SubmitButton name="do" value="submit">Ajukan Hitungan</SubmitButton></FormFoot>
    </form>
  );
}

// UI-5 destructive confirm (audit E2-12): the first click only asks; cancelling throws away every recorded line.
export function CancelCountForm({ ctx, count }: { ctx: RenderedContext; count: string }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(cancelCountAction, {});
  const [confirm, setConfirm] = useState(false);
  return (
    <form action={act} key={`x${s.n ?? 0}`} aria-label="Batalkan hitungan" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="count" value={count} />
      <FormNotice answer={s} />
      {confirm ? (
        <>
          <p className="m-0">Batalkan hitungan? Semua jumlah yang sudah dicatat dibuang.</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirm(false)}>Kembali</Button>
            <Button type="submit" variant="destructive" aria-disabled={pending}>Batalkan Hitungan</Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="outline" onClick={() => setConfirm(true)} className="justify-self-start">Batalkan Hitungan</Button>
      )}
    </form>
  );
}

// E2-08: Kelas Bahan, its own form and key (separate from Simpan Item).
const CLASS_HINT: Record<string, string> = {
  bulk: "Diambil dari stok ruang dan tidak dihitung per tindakan, misalnya kapas atau gel.",
  standard: "Dicatat per permintaan bahan untuk satu tindakan.",
  precise: "Dicatat per batch dengan jumlah yang tepat, misalnya toksin atau filler.",
};
export function ClassForm({ ctx, item, value }: { ctx: RenderedContext; item: string; value: string }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(setClassAction, {});
  const [cls, setCls] = useState(value);
  const id = useId();
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label="Kelas bahan" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="item" value={item} />
      <span id={`${id}-l`} className={FIELD_LABEL}>Kelas bahan</span>
      <FormSegmented name="class" value={cls} onValueChange={(v) => v && setCls(v)} aria-labelledby={`${id}-l`} aria-describedby={`${id}-h`}
        options={Object.entries(CLASS_LABEL).map(([v, l]) => ({ value: v, label: l }))} />
      <p id={`${id}-h`} className={FIELD_HINT}>{`${CLASS_HINT[cls] ?? ""} Berlaku untuk permintaan bahan berikutnya.`}</p>
      <FormNotice answer={s} />
      <FormFoot><Button type="submit" variant="outline" aria-disabled={pending || cls === value} disabled={cls === value}>Simpan Kelas</Button></FormFoot>
    </form>
  );
}

// E2-04: Catat Pemusnahan on one disposal candidate (CD-21: the pharmacist with a witness; the database sets the approval). A batch
// disposed of leaves the list, or its cell says that it waits: the page's Announcement carries the answer.
// held: quarantined, recalled or out of its temperature, which always waits for an approval (CD-21), so the button does not promise more.
export function DisposeForm({ ctx, batch, label, name, unit, max, held, witnesses }: {
  ctx: RenderedContext; batch: string; label: string; name: string; unit: string; max: number; held: boolean; witnesses: { id: string; name: string }[];
}) {
  const verb = held ? "Ajukan" : "Catat";
  const say = useAnnounce();
  const [s, act, pending] = useActionState<StockFormState, FormData>(async (p, f) => {
    const r = await disposeAction(p, f);
    if (r.ok) say(r.ok);
    return r;
  }, {});
  return (
    <FormSheet label={`${verb} Pemusnahan`} note={`${name}, batch ${label}. Sisa batch ${formatQtyId(max)} ${unit}.`} button={verb} buttonLabel={`${verb} pemusnahan ${name} batch ${label}`} answer={s}>{(key, fresh) => (
      <form action={act} onReset={stay} aria-label={`${verb} pemusnahan batch ${label}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="batch" value={batch} />
        <DisposeFields unit={unit} max={max} witnesses={witnesses} />
        {fresh && <FormNotice answer={s} />}
        {/* P2 sweep: below the SET-43 threshold the disposal posts at once and is irreversible, so it asks first (UI-5); an amount the batch does not have is not asked about, the answer refuses it. */}
        <ConfirmSubmit label={`${verb} Pemusnahan`} pending={pending}
          ask={(f) => String(f.get("reason") ?? "").trim().length < 3 || !f.get("witness") || !qtyFits(String(f.get("quantity") ?? ""), max) ? null
            : `Musnahkan ${String(f.get("quantity"))} ${unit} batch ${label}? ${held ? "Stok dikurangi setelah disetujui." : "Bila perlu persetujuan, stok dikurangi setelah disetujui; bila tidak, sekarang juga."} Tidak dapat dibatalkan.`} />
        <DrawerFooter className="px-0 pb-0"><DrawerClose asChild><Button type="button" variant="outline">Tutup</Button></DrawerClose></DrawerFooter>
      </form>
    )}</FormSheet>
  );
}
function DisposeFields({ unit, max, witnesses }: { unit: string; max: number; witnesses: { id: string; name: string }[] }) {
  const [witness, setWitness] = useState("");
  return (
    <>
      <div className={GRID2}>
        <Field label={`Jumlah (${unit})`}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="quantity" required placeholder="Contoh: 1.000 atau 2,5" defaultValue={formatQtyId(max)} />}</Field>
        <Field label="Saksi">{(c) => (
          <FormCombobox {...c} name="witness" required value={witness} onValueChange={setWitness} searchPlaceholder="Cari staf…">
            <option value="" disabled>Pilih staf yang menyaksikan</option>
            {witnesses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </FormCombobox>
        )}</Field>
      </div>
      <Field label="Keterangan">{(c) => <textarea {...c} name="reason" required minLength={3} maxLength={500} rows={2} className={FIELD_TEXTAREA} placeholder="Contoh: kedaluwarsa, dimusnahkan dengan berita acara No. 12" />}</Field>
    </>
  );
}

// PR-18 Tandai Obat Khusus (HYG-AUDIT-22): pharmacist only; irreversible, so the reason is followed by a confirm step
// (Enter in the reason opens the confirm instead of submitting: review S5 F2).
export function SpecialForm({ ctx, catalog, name, listed }: { ctx: RenderedContext; catalog: string; name: string; listed: boolean }) {
  const [s, act] = useActionState<StockFormState, FormData>(specialAction, {});
  const [confirm, setConfirm] = useState(false);
  if (listed) return s.ok ? <FormNotice answer={s} /> : null;
  return (
    <Sheet label="Tandai Obat Khusus">
      <form action={act} onReset={stay} onSubmit={(e) => { if (!confirm) { e.preventDefault(); setConfirm(true); } }} aria-label={`Tandai ${name} sebagai obat khusus`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="catalog" value={catalog} />
        <Field label="Alasan" help="Narkotika, psikotropika, dan obat yang mengandung prekursor (misalnya pseudoefedrin atau efedrin) tidak dapat diresepkan, diserahkan, atau dipakai sebagai bahan ruang tindakan. Tanda yang keliru dapat dicabut apoteker dengan alasan.">{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder="Contoh: golongan psikotropika" className={FIELD_INPUT} />}</Field>
        <RefusalAlert state={s} className="m-0 text-[var(--danger)]" />{/* a success from the other state is not replayed */}
        {confirm ? (
          <>
            <p className="m-0 [overflow-wrap:anywhere]">{`Tandai ${name} sebagai obat khusus? Item langsung tidak dapat diresepkan, diserahkan, atau dipakai di ruang tindakan.`}</p>
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setConfirm(false)}>Tidak</Button>
              <SubmitButton variant="destructive">Tandai Obat Khusus</SubmitButton>
            </div>
          </>
        ) : (
          <Button type="button" variant="outline" onClick={() => setConfirm(true)} className="justify-self-start">Lanjut</Button>
        )}
      </form>
    </Sheet>
  );
}

// Cabut Tanda Khusus (HYG-AUDIT-25, PR-18): the pharmacist (APJ) retires a wrong mark with a reason; the mark's history stays and the
// item can be marked again. Shared two-step confirm (kasir ConfirmSubmit: Enter only asks; "Ya" re-reads the form; ask never null).
export function RetireSpecialForm({ ctx, catalog, name, listed }: { ctx: RenderedContext; catalog: string; name: string; listed: boolean }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(retireSpecialAction, {});
  if (!listed) return s.ok ? <FormNotice answer={s} /> : null;
  return (
    <Sheet label="Cabut Tanda Khusus">
      <form action={act} onReset={stay} aria-label={`Cabut tanda obat khusus ${name}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="catalog" value={catalog} />
        <Field label="Alasan pencabutan" help="Riwayat tandanya tetap tersimpan. Item dapat ditandai lagi bila perlu.">{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder="Contoh: salah tandai, bukan golongan psikotropika" className={FIELD_INPUT} />}</Field>
        <RefusalAlert state={s} className="m-0 text-[var(--danger)]" />{/* a success from the other state is not replayed */}
        <ConfirmSubmit label="Cabut Tanda Khusus" pending={pending}
          ask={(f) => `Cabut tanda obat khusus ${name} dengan alasan "${String(f.get("reason") ?? "").trim()}"? Item kembali dapat diresepkan, diserahkan, dan dipakai di ruang tindakan.`} />
      </form>
    </Sheet>
  );
}

// Buang Sisa Vial (HYG-AUDIT-45, PR-18): pharmacist only, with a witness (as Pemusnahan). DEC-157: a lapsed leftover under the SET-43
// thresholds is wasted at once; otherwise a second approval (Owner from SET-43) and the vial stays as it is until approved. The reason is followed by the shared two-step confirm naming what is asked
// (kasir ConfirmSubmit: Enter only asks; "Ya" re-reads the form).
export function VialDisposeForm({ ctx, vial, label, remaining, depot, lapsed, witnesses, pending: waiting = false }: {
  ctx: RenderedContext; vial: string; label: string; remaining: string; depot: string; lapsed: boolean; witnesses: { id: string; name: string }[]; pending?: boolean;
}) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(disposeVialAction, {});
  const [witness, setWitness] = useState("");
  if (s.ok) return <FormNotice answer={s} />;
  if (waiting) return null; // a request waits for its decision (the page shows the badge)
  return (
    <Sheet label="Buang Sisa Vial">
      <form action={act} onReset={stay} aria-label={`Buang sisa vial ${label}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="vial" value={vial} />
        <Field label="Saksi">{(c) => (
          <FormCombobox {...c} name="witness" required value={witness} onValueChange={setWitness} searchPlaceholder="Cari staf…">
            <option value="" disabled>Pilih staf yang menyaksikan</option>
            {witnesses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </FormCombobox>
        )}</Field>
        <Field label="Alasan" help={lapsed
            ? "Nilai kecil langsung dibuang. Bila nilainya melewati batas, sekali ini atau dalam sebulan, menunggu persetujuan dulu."
            : "Alasan ini selalu menunggu persetujuan, dari Owner bila nilainya tinggi. Sampai disetujui, vial tetap seperti sekarang."}>{(c) => (
          <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={lapsed ? "Lewat batas pakai setelah dibuka" : ""}
            placeholder="Contoh: sisa vial tidak terpakai, terkontaminasi" className={FIELD_INPUT} />
        )}</Field>
        <FormNotice answer={s} />
        <ConfirmSubmit label="Ajukan Buang Sisa Vial" pending={pending}
          ask={(f) => String(f.get("reason") ?? "").trim().length < 3 || !f.get("witness") ? null
            : `Ajukan buang sisa vial batch ${label} (${remaining}) di ${depot}? Vial tidak dipakai lagi; ${lapsed
              ? "stok depot langsung dikurangi bila nilainya di bawah ambang, selain itu setelah disetujui. Tidak dapat dibatalkan."
              : "setelah disetujui, stok depot dikurangi dan tidak dapat dibatalkan."}`} />
      </form>
    </Sheet>
  );
}
