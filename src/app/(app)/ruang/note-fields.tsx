"use client";
// The fields under a treatment note (CF-3): a few taps per kind of treatment, the reaction of the skin and, when an injection has no product, why. Posted as
// one JSON value with the note; nothing is filled in beforehand.
import { useState } from "react";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT_CLINICAL } from "../../../components/ui/form-styles";
import { typedValue } from "../../../modules/treatment/device-fields";
import { CARE, HEAVY, NEEDS_PRODUCT, NO_PRODUCT, type NoteDetails, type NoteField, noteFields, ownFields, PRODUCT_TEXT, REACTION } from "../../../modules/treatment/note-fields";

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The stored details as the form types them. */
export const typedDetails = (category?: string | null, d?: NoteDetails | null): NoteDetails =>
  Object.fromEntries(noteFields(category).filter((f) => d?.[f.key]).map((f) => [f.key, f.kind === "number" ? typedValue(d![f.key]) : d![f.key]]));

function One({ f, v, set, required }: { f: NoteField; v: string; set: (v: string) => void; required?: boolean }) {
  // Three short answers fit in one row of buttons as wide as the longest; a longer list, or a long answer among three, is a menu.
  if (f.kind === "choice" && f.options!.length <= 3 && f.options!.every(([, l]) => l.length * f.options!.length <= 33)) return (
    <div className="grid min-w-0 content-start gap-1">
      <p className="m-0 text-sm font-medium">{f.label}</p>
      <FormSegmented clinical allowEmpty aria-label={f.label} value={v} onValueChange={set} options={f.options!.map(([value, l]) => ({ value, label: upper(l) }))} />
    </div>
  );
  return (
    <Field label={f.unit ? `${f.label} (${f.unit})` : f.label}>{(c) => f.kind === "choice" ? (
      <FormSelect {...c} clinical required={required} value={v} onValueChange={set}>
        <option value="">Belum diisi</option>
        {f.options!.map(([k, l]) => <option key={k} value={k}>{upper(l)}</option>)}
      </FormSelect>
    ) : f.kind === "number"
      ? <FormInput {...c} lock={f.decimals ? "decimal" : "digits"} maxLength={8} value={v} onChange={(e) => set(e.target.value)} className={FIELD_INPUT_CLINICAL} />
      : <input {...c} required={required} placeholder={`Tulis ${f.label.toLowerCase()}`} minLength={2} maxLength={200} value={v} onChange={(e) => set(e.target.value)} className={FIELD_INPUT_CLINICAL} />}</Field>
  );
}

/** `missing`: an injection that was done and has no product of the stock; the reason is then asked, and needed for a signature. */
export function NoteFields({ category, value, onChange, missing, signing }: { category?: string | null; value: NoteDetails; onChange: (v: NoteDetails) => void; missing: boolean; signing: boolean }) {
  const one = (f: NoteField, required = false) => <One key={f.key} f={f} v={value[f.key] ?? ""} set={(v) => onChange({ ...value, [f.key]: v })} required={required} />;
  const own = ownFields(category);
  const reaction = value.reaction ?? "";
  return (
    <div className="@container grid min-w-0 gap-4">
      <input type="hidden" name="category" value={category ?? ""} />
      <input type="hidden" name="details" value={JSON.stringify(value)} />
      {own.length > 0 && <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 @min-[32rem]:grid-cols-2">{own.map((f) => one(f))}</div>}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 @min-[32rem]:grid-cols-2">
        {one(REACTION, signing)}
        {reaction && reaction !== "none" && one(CARE)}
      </div>
      {HEAVY.includes(reaction) && <p role="status" className="m-0 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm">Setelah disimpan, Anda bisa memanggil dokter, mencatat insiden, dan meminta pasien ditelepon besok.</p>}
      {(missing || value.no_product) && NEEDS_PRODUCT.includes(category ?? "") && (
        <div className="grid min-w-0 gap-3 rounded-lg border border-warning/40 bg-warning-soft p-3">
          <p className="m-0 text-sm">Belum ada produk dari stok untuk tindakan ini. Tanpa produk dan batch, pasien tidak ditemukan bila produknya ditarik.</p>
          {one(NO_PRODUCT, signing)}
          {value.no_product === "stock_missing" && one(PRODUCT_TEXT, true)}
        </div>
      )}
    </div>
  );
}
/** Inside a sheet that keeps what was typed as text. */
export function SheetNoteFields({ typed, first, ...p }: { typed: string; first: NoteDetails; category?: string | null; missing: boolean; signing: boolean }) {
  const [value, setValue] = useState<NoteDetails>(() => { try { return typed ? JSON.parse(typed) as NoteDetails : first; } catch { return first; } });
  return <NoteFields {...p} value={value} onChange={setValue} />;
}
