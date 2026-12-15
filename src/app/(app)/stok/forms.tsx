"use client";
// Stok forms (UX-11; T-060). Every write form posts its rendered context (HYG-009 B2-1) and a fresh idempotency key
// (remounted after every answer: n); forms stay mounted after success so the result shows. One prominent action per
// screen; sheet forms open in place (disclosure) and stay open after an answer.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  cancelCountAction, disposeAction, disposeVialAction, holdAction, levelAction, openVialAction, receiveAction, recordCountAction, saveItemAction, retireSpecialAction, setClassAction, specialAction, startCountAction, submitCountAction,
  type StockFormState,
} from "./actions";
import { CLASS_LABEL, STORAGE_LABEL } from "./labels";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { ConfirmSubmit } from "../kasir/confirm";
import { formatQtyId } from "../../../modules/import/sheet";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground";
const field = "grid min-w-0 content-start gap-1";

function Notice({ s }: { s: StockFormState }) {
  return (
    <>
      <RefusalAlert state={s} className="m-0 text-[var(--danger)]" />
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
// A sheet: a plain button that opens the form in place; kept open once used.
function Sheet({ label, prominent, children }: { label: string; prominent?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  // Content width, not a full-width bar in a grid parent (audit V-R5 P2 "Hitung Stok", P3 "Terima Stok").
  if (!open) return <Button type="button" variant={prominent ? "default" : "plain"} onClick={() => setOpen(true)} className="justify-self-start">{label}</Button>;
  return <div className="grid min-w-0 gap-3 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-4">{children}</div>;
}

export type ItemFormValue = {
  id?: string; unit: string; vial_size: number | null; opened_use_hours: number | null; storage: string; registration_no: string | null; high_value: boolean; active: boolean;
  material_class?: string;
};
export function ItemForm({ ctx, options, value, unitLocked = false }: {
  ctx: RenderedContext; options?: { catalog_item_id: string; name: string; code: string }[]; value?: ItemFormValue; unitLocked?: boolean;
}) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(saveItemAction, {});
  const id = useId();
  const v = value;
  return (
    <form action={act} key={`i${s.n ?? 0}`} aria-label={v ? "Ubah item" : "Tambah item"} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key />
      {v?.id && <input type="hidden" name="item" value={v.id} />}
      {!v && (
        <div className={field}>
          <label htmlFor={`${id}-c`}>Item katalog</label>
          <FormCombobox id={`${id}-c`} name="catalog_item" required defaultValue="" searchPlaceholder="Cari item katalog…">
            <option value="" disabled>Pilih bahan atau produk</option>
            {(options ?? []).map((o) => <option key={o.catalog_item_id} value={o.catalog_item_id}>{`${o.name} (${o.code})`}</option>)}
          </FormCombobox>
          <p className={hint}>Hanya bahan (BHP) dan produk katalog yang belum ada di Master Item.</p>
        </div>
      )}
      <div className="grid min-w-0 gap-3 min-[820px]:grid-cols-2 items-start">
        <div className={field}>
          <label htmlFor={`${id}-u`}>Satuan pakai</label>
          <input id={`${id}-u`} name="unit" required maxLength={12} defaultValue={v?.unit ?? ""} placeholder="Contoh: ml, U, pcs" className={input}
            readOnly={unitLocked} aria-readonly={unitLocked || undefined} />
          <p className={hint}>{unitLocked ? "Tidak dapat diubah: item sudah punya batch, batas stok, atau hitungan." : "Mis. ml, U, pcs. Tidak dapat diubah setelah ada stok."}</p>
        </div>
        <div className={field}>
          <label htmlFor={`${id}-s`}>Suhu simpan</label>
          <FormSelect id={`${id}-s`} name="storage" defaultValue={v?.storage ?? "ruang"}>
            {Object.entries(STORAGE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        </div>
        <div className={field}>
          <label htmlFor={`${id}-v`}>Ukuran vial (satuan pakai)</label>
          <FormInput id={`${id}-v`} lock="none" inputMode="decimal" name="vial_size" defaultValue={formatQtyId(v?.vial_size)} placeholder="Contoh: 100 atau 0,5" />
        </div>
        <div className={field}>
          <label htmlFor={`${id}-h`}>Batas pakai setelah dibuka (jam)</label>
          <FormInput id={`${id}-h`} lock="digits" name="opened_use_hours" defaultValue={v?.opened_use_hours ?? ""} placeholder="Contoh: 24" />
          <p className={hint}>Kosongkan keduanya untuk item yang bukan vial.</p>
        </div>
        <div className={field}>
          <label htmlFor={`${id}-r`}>Nomor izin edar (BPOM/KFA)</label>
          <FormInput id={`${id}-r`} lock="uppercaseCode" name="registration_no" maxLength={40} defaultValue={v?.registration_no ?? ""} placeholder="Contoh: NA18240100001" />
        </div>
      </div>
      <label className="flex min-h-[var(--target)] items-center gap-3"><input type="checkbox" name="high_value" defaultChecked={v?.high_value ?? false} className="size-5" /> Nilai tinggi (dihitung lebih sering)</label>
      {v && <label className="flex min-h-[var(--target)] items-center gap-3"><input type="checkbox" name="active" defaultChecked={v.active} className="size-5" /> Aktif</label>}
      <Notice s={s} />
      {/* H-12: on /stok/item/[id] "Terima Stok" is the one tinted action, so saving the item's data is a section save (outline). */}
      <Button type="submit" variant={v ? "outline" : "default"} aria-disabled={pending} className="justify-self-start">{v ? "Simpan Item" : "Tambah Item"}</Button>
    </form>
  );
}

// DEC-145 (4) (BILL-34): a Penerimaan names its supplier and unit cost and is recorded as a direct supplier receipt
// (Dr persediaan / Cr GRNI, cleared by the supplier invoice); only Stok awal is received without a supplier.
export function ReceiveForm({ ctx, item, branch, unit, suppliers, prominent }: {
  ctx: RenderedContext; item: string; branch: string; unit: string; suppliers: { id: string; name: string }[]; prominent?: boolean;
}) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(receiveAction, {});
  const [reason, setReason] = useState<"penerimaan" | "stok_awal">("penerimaan");
  const id = useId();
  return (
    <Sheet label="Terima Stok" prominent={prominent}>
      <form action={act} key={`r${s.n ?? 0}`} aria-label="Terima stok" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="item" value={item} /><input type="hidden" name="branch" value={branch} />
        <div className="grid min-w-0 gap-3 min-[820px]:grid-cols-2 items-start">
          <div className={field}>
            <label htmlFor={`${id}-a`}>Asal</label>
            <FormSelect id={`${id}-a`} name="reason" value={reason} onChange={(e) => setReason(e.target.value === "stok_awal" ? "stok_awal" : "penerimaan")}>
              <option value="penerimaan">Penerimaan dari pemasok</option><option value="stok_awal">Stok awal</option>
            </FormSelect>
          </div>
          {reason === "penerimaan" && (
            <div className={field}>
              <label htmlFor={`${id}-s`}>Pemasok</label>
              <FormCombobox id={`${id}-s`} name="supplier" required requiredMessage="Pilih pemasok, atau ubah Asal ke Stok awal." defaultValue={s.values?.supplier ?? ""} searchPlaceholder="Cari pemasok…">
                <option value="" disabled>Pilih pemasok</option>
                {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </FormCombobox>
              {suppliers.length === 0 && <p className={hint}>Belum ada pemasok aktif. Tambahkan dulu di Pembelian › Pemasok.</p>}
            </div>
          )}
          <div className={field}><label htmlFor={`${id}-b`}>Nomor batch</label><FormInput id={`${id}-b`} lock="uppercaseCode" name="batch_no" required maxLength={40} defaultValue={s.values?.batch_no} placeholder="Contoh: B260401" /></div>
          <div className={field}><label htmlFor={`${id}-e`}>Kedaluwarsa</label><FormDatePicker id={`${id}-e`} name="expiry" required defaultValue={s.values?.expiry} /></div>
          <div className={field}><label htmlFor={`${id}-q`}>{`Jumlah (${unit})`}</label><FormInput id={`${id}-q`} lock="none" inputMode="decimal" name="quantity" required defaultValue={s.values?.quantity} placeholder="Contoh: 1.000 atau 2,5" /></div>
          {/* HYG-AUDIT-46: Stok awal is valued too (opening stock at its unit cost, 11), so the price is asked for both origins. */}
          <div className={field}>
            <label htmlFor={`${id}-c`}>{`Harga satuan per ${unit} (Rp)`}</label>
            <FormInput id={`${id}-c`} lock="digits" name="unit_cost" required defaultValue={s.values?.unit_cost} placeholder="Contoh: 75000" />
            {reason === "stok_awal" && <p className={hint}>Nilai pokok stok awal; dipakai untuk nilai persediaan dan pemusnahan.</p>}
          </div>
          {reason === "penerimaan" && (
            <div className={field}><label htmlFor={`${id}-n`}>Nomor surat jalan (opsional)</label><FormInput id={`${id}-n`} lock="none" name="note" maxLength={40} defaultValue={s.values?.note} placeholder="Contoh: SJ-2026-001" /></div>
          )}
        </div>
        <Notice s={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Terima</Button>
      </form>
    </Sheet>
  );
}

export function LevelForm({ ctx, item, branch, min, target, unit }: { ctx: RenderedContext; item: string; branch: string; min: number | null; target: number | null; unit: string }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(levelAction, {});
  const id = useId();
  return (
    <Sheet label="Atur Min/Target">
      <form action={act} key={`l${s.n ?? 0}`} aria-label="Atur batas stok" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="item" value={item} /><input type="hidden" name="branch" value={branch} />
        <div className="grid min-w-0 gap-3 min-[820px]:grid-cols-2 items-start">
          <div className={field}><label htmlFor={`${id}-m`}>{`Minimum (${unit})`}</label><FormInput id={`${id}-m`} lock="none" inputMode="decimal" name="min" required defaultValue={s.values?.min ?? formatQtyId(min)} placeholder="Contoh: 5 atau 2,5" /></div>
          <div className={field}><label htmlFor={`${id}-t`}>{`Target (${unit})`}</label><FormInput id={`${id}-t`} lock="none" inputMode="decimal" name="target" required defaultValue={s.values?.target ?? formatQtyId(target)} placeholder="Contoh: 1.000" /></div>
        </div>
        <Notice s={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Batas</Button>
      </form>
    </Sheet>
  );
}

// The forms stay mounted when the batch changes (a vial opened, a hold set, a recall): the result stays on screen
// (T-054 lesson); only the buttons follow the new state.
// T-065 (PR-18): every hold and release asks for the reason.
const HOLD_REASON = { quarantined: "Alasan karantina", temperature_excursion: "Catatan suhu menyimpang", recalled: "Alasan penarikan", active: "Alasan pelepasan" } as const;
const HOLD_SUBMIT = { quarantined: "Karantina", temperature_excursion: "Tahan Batch", recalled: "Tarik Batch", active: "Lepas Batch" } as const;
// Buka Vial (HYG-AUDIT-46): `openIn` lists the depots holding the batch with no open vial still in use; a choice only when more than one.
export function BatchActions({ ctx, batch, state, vialItem, canHold, canOpen, openIn, label }: {
  ctx: RenderedContext; batch: string; state: string; vialItem: boolean; canHold: boolean; canOpen: boolean; openIn: { id: string; name: string }[]; label: string;
}) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(holdAction, {});
  const [v, actV, pendingV] = useActionState<StockFormState, FormData>(openVialAction, {});
  const [hold, setHold] = useState<"" | "quarantined" | "temperature_excursion" | "recalled" | "active">("");
  const id = useId();
  if (!canHold && !(canOpen && vialItem)) return null;
  return (
    <div className="grid min-w-0 gap-2">
      {canOpen && vialItem && (
        <form action={actV} key={`v${v.n ?? 0}`} aria-label={`Buka vial ${label}`} className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="batch" value={batch} />
          {openIn.length > 0 && state === "active" && (openIn.length === 1 ? <input type="hidden" name="depot" value={openIn[0].id} /> : (
            <div className={`${field} max-w-md`}>
              <label htmlFor={`${id}-vd`}>Buka vial di depot</label>
              <FormSelect id={`${id}-vd`} name="depot" defaultValue={openIn[0].id}>{openIn.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect>
            </div>
          ))}
          <Notice s={v} />
          {openIn.length > 0 && state === "active" && <Button type="submit" variant="plain" aria-disabled={pendingV} className="justify-self-start">Buka Vial</Button>}
        </form>
      )}
      {canHold && (
        <form action={act} key={`h${s.n ?? 0}`} aria-label={`Status batch ${label}`} className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="batch" value={batch} />
          {hold && (
            <div className={field}>
              <label htmlFor={`${id}-r`}>{HOLD_REASON[hold]}</label>
              <input id={`${id}-r`} name="reason" required minLength={3} maxLength={300} placeholder={`Tulis ${HOLD_REASON[hold].toLowerCase()}`} className={input} />
              <input type="hidden" name="state" value={hold} />
            </div>
          )}
          <Notice s={s} />
          {state !== "recalled" && <div className="flex min-w-0 flex-wrap gap-2">
            {hold
              ? <Button type="submit" variant={hold === "recalled" ? "destructive" : "default"} aria-disabled={pending}>{HOLD_SUBMIT[hold]}</Button>
              : <>
                  {state === "active" && <Button type="button" variant="plain" onClick={() => setHold("quarantined")}>Karantina…</Button>}
                  {state === "active" && <Button type="button" variant="plain" onClick={() => setHold("temperature_excursion")}>Suhu Menyimpang…</Button>}
                  {(state === "quarantined" || state === "temperature_excursion") && <Button type="button" variant="plain" onClick={() => setHold("active")}>Lepas…</Button>}
                  <Button type="button" variant="plain" onClick={() => setHold("recalled")}>Tarik…</Button>
                </>}
          </div>}
        </form>
      )}
    </div>
  );
}

export function StartCountForm({ ctx, items, depots }: { ctx: RenderedContext; items: { id: string; name: string; unit: string }[]; depots: { id: string; name: string }[] }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(startCountAction, {});
  const id = useId();
  return (
    <Sheet label="Hitung Stok" prominent>
      <form action={act} key={`s${s.n ?? 0}`} aria-label="Mulai hitung stok" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key />
        <fieldset className="grid min-w-0 gap-1 border-0 p-0">
          <legend className="mb-1">Item yang dihitung</legend>
          <p className={hint}>Kosongkan untuk menghitung semua item yang punya stok.</p>
          {items.map((i) => (
            <label key={i.id} className="flex min-h-[44px] min-w-0 items-center gap-3 [overflow-wrap:anywhere]"><input type="checkbox" name="items" value={i.id} className="size-5 shrink-0" />{i.name}</label>
          ))}
        </fieldset>
        {/* E2-09: a count can hold only one depot's stock (DEC-071: stock is held per depot). */}
        {depots.length > 1 && (
          <div className={field}>
            <label htmlFor={`${id}-d`}>Depot</label>
            <FormSelect id={`${id}-d`} name="depot" defaultValue="">
              <option value="">Semua depot</option>
              {depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </FormSelect>
          </div>
        )}
        <label className="flex min-h-[var(--target)] items-center gap-3"><input type="checkbox" name="blind" defaultChecked className="size-5" /> Hitung buta (jumlah sistem disembunyikan)</label>
        <Notice s={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Mulai Hitung</Button>
      </form>
    </Sheet>
  );
}

export function CountLineForm({ ctx, count, line, counted, unit, label }: { ctx: RenderedContext; count: string; line: string; counted: number | null; unit: string; label: string }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(recordCountAction, {});
  const id = useId();
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label={`Hitung ${label}`} className="flex min-w-0 flex-wrap items-end gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="count" value={count} /><input type="hidden" name="line" value={line} />
      <div className="grid min-w-0 flex-1 gap-1">
        <label htmlFor={`${id}-q`}>{`Terhitung (${unit})`}</label>
        <FormInput id={`${id}-q`} lock="none" inputMode="decimal" name="counted" required defaultValue={formatQtyId(counted)} placeholder="Masukkan hasil hitung, mis. 40 atau 2,5" />
      </div>
      <Button type="submit" variant="plain" aria-disabled={pending}>Catat</Button>
      <div className="basis-full"><Notice s={s} /></div>
    </form>
  );
}

// Kept mounted after the count is submitted (open = false) so the answer stays on screen.
export function SubmitCountForm({ ctx, count, open }: { ctx: RenderedContext; count: string; open: boolean }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(submitCountAction, {});
  const id = useId();
  if (!open) return s.ok ? <Notice s={{ ok: s.ok }} /> : <p className="m-0 text-[var(--label-2)]">Hitungan sudah diajukan.</p>;
  return (
    <form action={act} key={`a${s.n ?? 0}`} aria-label="Ajukan hitungan" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="count" value={count} />
      <div className={field}>
        <label htmlFor={`${id}-r`}>Keterangan</label>
        <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} placeholder="Tulis keterangan hasil hitung stok" className={input} />
        <p className={hint}>Selisih di atas ambang (Pengaturan › Uang & Kasir) menunggu persetujuan Owner atau Manajer.</p>
      </div>
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending} className="justify-self-start">Ajukan Hitungan</Button>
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
      <Notice s={s} />
      {confirm ? (
        <>
          <p className="m-0">Batalkan hitungan? Semua jumlah yang sudah dicatat dibuang.</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="button" variant="plain" onClick={() => setConfirm(false)}>Batal</Button>
            <Button type="submit" variant="destructive" aria-disabled={pending}>Batalkan Hitungan</Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="secondary" onClick={() => setConfirm(true)} className="justify-self-start">Batalkan Hitungan</Button>
      )}
    </form>
  );
}

// E2-08: Kelas Bahan, its own form and key (separate from Simpan Item).
const CLASS_HINT: Record<string, string> = {
  bulk: "Curah: dipakai dari stok ruang tanpa hitung per tindakan.",
  standard: "Standar: dicatat per permintaan bahan.",
  precise: "Presisi: dicatat per batch dan jumlah tepat.",
};
export function ClassForm({ ctx, item, value }: { ctx: RenderedContext; item: string; value: string }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(setClassAction, {});
  const [cls, setCls] = useState(value);
  const id = useId();
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label="Kelas bahan" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="item" value={item} />
      <span id={`${id}-l`} className="font-semibold">Kelas bahan</span>
      <FormSegmented name="class" value={cls} onValueChange={(v) => v && setCls(v)} aria-labelledby={`${id}-l`} aria-describedby={`${id}-h`}
        options={Object.entries(CLASS_LABEL).map(([v, l]) => ({ value: v, label: l }))} />
      <p id={`${id}-h`} className={hint}>{`${CLASS_HINT[cls] ?? ""} Berlaku untuk permintaan bahan berikutnya.`}</p>
      <Notice s={s} />
      <Button type="submit" variant="outline" aria-disabled={pending || cls === value} disabled={cls === value} className="justify-self-start">Simpan Kelas</Button>
    </form>
  );
}

// E2-04: Catat Pemusnahan on one disposal candidate (CD-21: the pharmacist with a witness; the database sets the approval).
export function DisposeForm({ ctx, batch, label, unit, max, witnesses }: {
  ctx: RenderedContext; batch: string; label: string; unit: string; max: number; witnesses: { id: string; name: string }[];
}) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(disposeAction, {});
  const [confirm, setConfirm] = useState(false);
  const [quantity, setQuantity] = useState(formatQtyId(max));
  const id = useId();
  return (
    <Sheet label="Catat Pemusnahan">
      <form action={act} key={`d${s.n ?? 0}`} onSubmit={(e) => { if (!confirm) { e.preventDefault(); setConfirm(true); } }} aria-label={`Catat pemusnahan batch ${label}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="batch" value={batch} />
        <div className="grid min-w-0 gap-3 min-[820px]:grid-cols-2 items-start">
          <div className={field}>
            <label htmlFor={`${id}-q`}>{`Jumlah (${unit})`}</label>
            <FormInput id={`${id}-q`} lock="none" inputMode="decimal" name="quantity" required placeholder="Contoh: 1.000 atau 2,5" value={quantity} onChange={(e) => { setQuantity(e.target.value); setConfirm(false); }} />
            <p className={hint}>{`Paling banyak sisa batch: ${formatQtyId(max)} ${unit}.`}</p>
          </div>
          <div className={field}>
            <label htmlFor={`${id}-w`}>Saksi</label>
            <FormCombobox id={`${id}-w`} name="witness" required defaultValue="" searchPlaceholder="Cari staf…">
              <option value="" disabled>Pilih staf yang menyaksikan</option>
              {witnesses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </FormCombobox>
          </div>
        </div>
        <div className={field}>
          <label htmlFor={`${id}-r`}>Keterangan</label>
          <textarea id={`${id}-r`} name="reason" required minLength={3} maxLength={500} rows={2} className={FIELD_TEXTAREA} placeholder="Contoh: kedaluwarsa, dimusnahkan dengan berita acara No. 12" />
        </div>
        <Notice s={s} />
        {/* P2 sweep: below the SET-43 threshold the disposal posts at once and is irreversible, so it asks first (UI-5). */}
        {confirm ? (
          <>
            <p className="m-0 [overflow-wrap:anywhere]">{`Musnahkan ${quantity || "0"} ${unit} batch ${label}? Stok dikurangi dan tidak dapat dibatalkan.`}</p>
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button type="button" variant="plain" onClick={() => setConfirm(false)}>Tidak</Button>
              <Button type="submit" variant="destructive" aria-disabled={pending}>{pending ? "Mencatat…" : "Catat Pemusnahan"}</Button>
            </div>
          </>
        ) : (
          <Button type="button" variant="destructive" onClick={() => setConfirm(true)} className="justify-self-start">Catat Pemusnahan</Button>
        )}
      </form>
    </Sheet>
  );
}

// PR-18 Tandai Obat Khusus (HYG-AUDIT-22): pharmacist only; irreversible, so the reason is followed by a confirm step
// (Enter in the reason opens the confirm instead of submitting: review S5 F2).
export function SpecialForm({ ctx, catalog, name, listed }: { ctx: RenderedContext; catalog: string; name: string; listed: boolean }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(specialAction, {});
  const [confirm, setConfirm] = useState(false);
  const id = useId();
  if (listed) return s.ok ? <Notice s={s} /> : null;
  return (
    <Sheet label="Tandai Obat Khusus">
      <form action={act} key={`o${s.n ?? 0}`} onSubmit={(e) => { if (!confirm) { e.preventDefault(); setConfirm(true); } }} aria-label={`Tandai ${name} sebagai obat khusus`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="catalog" value={catalog} />
        <div className={field}>
          <label htmlFor={`${id}-r`}>Alasan</label>
          <input id={`${id}-r`} name="reason" required minLength={3} maxLength={300} placeholder="Contoh: golongan psikotropika" className={input} />
          <p className={hint}>Obat khusus (narkotika/psikotropika) tidak dapat diresepkan, diserahkan, atau dipakai sebagai bahan ruang tindakan. Tanda yang keliru dapat dicabut apoteker dengan alasan.</p>
        </div>
        <RefusalAlert state={s} className="m-0 text-[var(--danger)]" />{/* a success from the other state is not replayed */}
        {confirm ? (
          <>
            <p className="m-0 [overflow-wrap:anywhere]">{`Tandai ${name} sebagai obat khusus? Item langsung tidak dapat diresepkan, diserahkan, atau dipakai di ruang tindakan.`}</p>
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button type="button" variant="plain" onClick={() => setConfirm(false)}>Tidak</Button>
              <Button type="submit" variant="destructive" aria-disabled={pending}>{pending ? "Menyimpan…" : "Tandai Obat Khusus"}</Button>
            </div>
          </>
        ) : (
          <Button type="button" variant="secondary" onClick={() => setConfirm(true)} className="justify-self-start">Lanjut</Button>
        )}
      </form>
    </Sheet>
  );
}

// Cabut Tanda Khusus (HYG-AUDIT-25, PR-18): the pharmacist (APJ) retires a wrong mark with a reason; the mark's history stays and the
// item can be marked again. Shared two-step confirm (kasir ConfirmSubmit: Enter only asks; "Ya" re-reads the form; ask never null).
export function RetireSpecialForm({ ctx, catalog, name, listed }: { ctx: RenderedContext; catalog: string; name: string; listed: boolean }) {
  const [s, act, pending] = useActionState<StockFormState, FormData>(retireSpecialAction, {});
  const id = useId();
  if (!listed) return s.ok ? <Notice s={s} /> : null;
  return (
    <Sheet label="Cabut Tanda Khusus">
      <form action={act} key={`x${s.n ?? 0}`} aria-label={`Cabut tanda obat khusus ${name}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="catalog" value={catalog} />
        <div className={field}>
          <label htmlFor={`${id}-r`}>Alasan pencabutan</label>
          <input id={`${id}-r`} name="reason" required minLength={3} maxLength={300} placeholder="Contoh: salah tandai, bukan golongan psikotropika" className={input} />
          <p className={hint}>Riwayat tanda (siapa, kapan, alasan) tetap tersimpan. Item dapat ditandai lagi bila perlu.</p>
        </div>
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
  const id = useId();
  if (s.ok) return <Notice s={s} />;
  if (waiting) return null; // a request waits for its decision (the page shows the badge)
  return (
    <Sheet label="Buang Sisa Vial">
      <form action={act} key={`w${s.n ?? 0}`} aria-label={`Buang sisa vial ${label}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="vial" value={vial} />
        <div className={field}>
          <label htmlFor={`${id}-w`}>Saksi</label>
          <FormCombobox id={`${id}-w`} name="witness" required defaultValue="" searchPlaceholder="Cari staf…">
            <option value="" disabled>Pilih staf yang menyaksikan</option>
            {witnesses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </FormCombobox>
        </div>
        <div className={field}>
          <label htmlFor={`${id}-r`}>Alasan</label>
          <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} defaultValue={lapsed ? "Lewat batas pakai setelah dibuka" : ""}
            placeholder="Contoh: sisa vial tidak terpakai, terkontaminasi" className={input} />
          <p className={hint}>{lapsed
            ? "Lewat batas pakai: langsung dibuang bila nilainya di bawah ambang persetujuan kedua (per kejadian dan per bulan); selain itu menunggu persetujuan."
            : "Alasan selain lewat batas pakai selalu menunggu persetujuan kedua (Owner untuk nilai tinggi); vial tetap seperti sekarang sampai disetujui."}</p>
        </div>
        <Notice s={s} />
        <ConfirmSubmit label="Ajukan Buang Sisa Vial" pending={pending}
          ask={(f) => String(f.get("reason") ?? "").trim().length < 3 || !f.get("witness") ? null
            : `Ajukan buang sisa vial batch ${label} (${remaining}) di ${depot}? Vial tidak dipakai lagi; ${lapsed
              ? "stok depot langsung dikurangi bila nilainya di bawah ambang, selain itu setelah disetujui. Tidak dapat dibatalkan."
              : "setelah disetujui, stok depot dikurangi dan tidak dapat dibatalkan."}`} />
      </form>
    </Sheet>
  );
}
