"use client";
// The fields of Data Item added by 0217 (N08, P16): the purchase pack, and the marks 'toksin', 'nilai tinggi' and who may share an opened
// vial. Taking a mark away asks why (STOCK-12): the item is then counted less often and its disposal needs less approval.
import { useState } from "react";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { formatQtyId } from "../../../../modules/import/sheet";
import type { PatientUse } from "../../../../modules/inventory/stock";
import { PATIENT_USE_LABEL } from "../labels";

export type ItemExtra = { toxin?: boolean; patient_use?: PatientUse | null; purchase_unit?: string | null; pack_size?: number | null;
  registration_until?: string | null; registration_checked_on?: string | null; barcode?: string | null };
type Typed = Record<string, string> | undefined;
const CHECK = "flex min-h-[var(--target)] items-center gap-3 text-sm";

/** 0388: until when the number on the pack holds, when somebody last looked it up, and the code a scanner reads. */
export function ItemNumber({ value: v, typed }: { value?: ItemExtra; typed?: Typed }) {
  return (
    <>
      <Field label="Izin edar berlaku sampai" optional help="Diingatkan 90 dan 30 hari sebelumnya. Notifikasi kosmetik berlaku paling lama 3 tahun.">{(c) => (
        <FormDatePicker {...c} name="registration_until" defaultValue={typed?.registration_until ?? v?.registration_until ?? ""} />
      )}</Field>
      <Field label="Terakhir dicek di cekbpom" optional help="Nomor dan masa berlakunya dapat dilihat di cekbpom.pom.go.id.">{(c) => (
        <FormDatePicker {...c} name="registration_checked_on" defaultValue={typed?.registration_checked_on ?? v?.registration_checked_on ?? ""} />
      )}</Field>
      <Field label="Barcode" optional help="Pindai kemasannya di sini, atau ketik angkanya.">{(c) => (
        <FormInput {...c} lock="uppercaseCode" name="barcode" maxLength={48} defaultValue={typed?.barcode ?? v?.barcode ?? ""} placeholder="Contoh: 8991234567890"
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      )}</Field>
    </>
  );
}

export function ItemPack({ value: v, typed }: { value?: ItemExtra; typed?: Typed }) {
  return (
    <>
      <Field label="Satuan beli" optional help="Bila dibeli per kemasan. Stok tetap dicatat dalam satuan pakai.">{(c) => (
        <input {...c} name="purchase_unit" maxLength={12} defaultValue={typed?.purchase_unit ?? v?.purchase_unit ?? ""} placeholder="Contoh: box" className={FIELD_INPUT} />
      )}</Field>
      <Field label="Isi per kemasan (satuan pakai)" optional>{(c) => (
        <FormInput {...c} lock="none" inputMode="decimal" name="pack_size" defaultValue={typed?.pack_size ?? formatQtyId(v?.pack_size)} placeholder="Contoh: 100" />
      )}</Field>
    </>
  );
}

export function ItemMarks({ value: v, typed, onToxin }: { value?: ItemExtra & { high_value: boolean }; typed?: Typed; onToxin?: (on: boolean) => void }) {
  const [toxin, setToxin] = useState(v?.toxin ?? false);
  const [use, setUse] = useState<string>(v?.patient_use ?? "");
  const [high, setHigh] = useState(v?.high_value ?? false);
  const removed = (v?.toxin && !toxin) || (v?.high_value && !high);
  return (
    <div className="grid min-w-0 flex-[1_1_100%] gap-3">
      <div className="flex min-w-0 flex-wrap gap-x-6 gap-y-2">
        <label className={CHECK}><input type="checkbox" name="toxin" defaultChecked={toxin} onChange={(e) => { setToxin(e.target.checked); onToxin?.(e.target.checked); if (e.target.checked && !use) setUse("one"); }} className="size-5" /> Toksin (dihitung setiap hari)</label>
        <label className={CHECK}><input type="checkbox" name="high_value" defaultChecked={high} onChange={(e) => setHigh(e.target.checked)} className="size-5" /> Nilai tinggi (dihitung lebih sering)</label>
      </div>
      {removed && (
        <Field label="Alasan mencabut tanda" help="Manajer cabang diberi tahu.">{(c) => (
          <input {...c} name="mark_reason" required minLength={3} maxLength={300} defaultValue={typed?.mark_reason ?? ""} placeholder="Contoh: salah tanda sejak awal" className={FIELD_INPUT} />
        )}</Field>
      )}
      <Field label="Pemakaian setelah dibuka" help="Kemasan satu pasien yang dipakai lagi untuk pasien lain ditahan sampai dokter menulis alasannya. Alat tidak pernah dipakai bersama. Alat tanpa ukuran vial selalu dicatat utuh, misalnya 1, bukan setengah. Kosmetik dalam jar atau tube: tulis tanggal dibuka di kemasannya, ikuti simbol jar di kemasan, dan bila tidak ada simbol paling lama 12 bulan." className="max-w-md">{(c) => (
        <FormSelect {...c} name="patient_use" value={use} onValueChange={setUse}>
          <option value="">Belum ditentukan</option>
          {(Object.keys(PATIENT_USE_LABEL) as PatientUse[]).map((k) => <option key={k} value={k}>{PATIENT_USE_LABEL[k]}</option>)}
        </FormSelect>
      )}</Field>
    </div>
  );
}
