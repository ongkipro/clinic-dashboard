"use client";
// The forms of P17 (0253): lama pakai, serahkan sebagian, tujuan salinan, ambil sisa atau ulang, buat racikan. Typed values survive a refusal (values).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Field, FieldGroup } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { allergiesInName } from "../pemeriksaan/labels";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { FIELD_HINT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";
import type { RenderedContext } from "../../../modules/org/context/context";
import { cancelPickupAction, compoundAction, copyAction, daysAction, pickupAction, type RxFormState, splitAction, dispensingUseAction } from "./rx-actions";
import { FORM_LABEL } from "./labels";
import { MAX_INGREDIENTS } from "./rx-model";

/** 0557: nobody said yet whether it is swallowed (`answer` null), or the pharmacist corrects what was said here. */
export function UseForm({ ctx, dispensing, answer }: { ctx: RenderedContext; dispensing: string; answer: boolean | null }) {
  const [s, act] = useActionState<RxFormState, FormData>(dispensingUseAction, {});
  return (
    <form action={act} key={`u${s.n ?? 0}`} aria-label="Dioles atau diminum" className="grid min-w-0 gap-2 print:hidden">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="dispensing" value={dispensing} />
      {answer === null && <p className="m-0 text-sm font-medium text-warning [overflow-wrap:anywhere]">Dioles atau diminum? Jawab dulu sebelum mencetak etiket.</p>}
      <div className="flex min-w-0 flex-wrap gap-2">
        {answer !== true && <SubmitButton variant="outline" name="use" value="luar">{answer === null ? "Dioles" : "Ubah ke Dioles"}</SubmitButton>}
        {answer !== false && <SubmitButton variant="outline" name="use" value="minum">{answer === null ? "Diminum" : "Ubah ke Diminum"}</SubmitButton>}
      </div>
      {answer === null && <p className={FIELD_HINT}>Dioles untuk semua yang dipakai di luar tubuh. Etiketnya memuat OBAT LUAR, TIDAK UNTUK DIMINUM.</p>}
      <FormNotice answer={s} />
    </form>
  );
}

export function DaysForm({ ctx, dispensing, days, needed, prescribed }: { ctx: RenderedContext; dispensing: string; days: number | null; needed: boolean; prescribed: boolean }) {
  const [s, act] = useActionState<RxFormState, FormData>(daysAction, {});
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label="Lama pakai obat" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="dispensing" value={dispensing} />
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <Field label="Cukup untuk berapa hari" optional={!needed} className="max-w-64 flex-[1_1_12rem]">
          {(c) => <FormInput {...c} name="days" lock="digits" maxLength={3} required={needed} defaultValue={s.values?.days ?? String(days ?? "")} placeholder="Contoh: 30" />}
        </Field>
        <SubmitButton variant="outline">Simpan Lama Pakai</SubmitButton>
      </div>
      <p className={FIELD_HINT}>{prescribed ? "Hitung dari jumlah dan aturan pakai yang ditulis dokter." : "Hitung dari jumlah dan cara pakai di kemasan."} Dipakai untuk memilih batch yang tahan sampai obatnya habis.</p>
      <FormNotice answer={s} />
    </form>
  );
}

export function SplitForm({ ctx, dispensing, name, total, unit, paid }: { ctx: RenderedContext; dispensing: string; name: string; total: number; unit: string; paid: boolean }) {
  const [s, act] = useActionState<RxFormState, FormData>(splitAction, {});
  return (
    <FormSheet label="Serahkan Sebagian" buttonLabel={`Serahkan sebagian: ${name}`} answer={s}
      note={paid ? `${name}. Yang sudah dibayar tetap milik pasien. Sisanya menunggu di Siapkan sampai diambil.` : `${name}. Kasir hanya menagih yang diserahkan sekarang. Sisanya dapat diambil selama resep masih berlaku.`}>{(key, fresh) => (
      <form action={act} key={`s${s.n ?? 0}`} aria-label="Serahkan sebagian" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="dispensing" value={dispensing} />
        <Field label={`Diserahkan sekarang (dari ${total} ${unit})`}>
          {(c) => <FormInput {...c} name="quantity" lock="digits" maxLength={6} required defaultValue={s.values?.quantity ?? ""} placeholder={`1 sampai ${total - 1}`} />}
        </Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Bagi Penyerahan" />
      </form>
    )}</FormSheet>
  );
}

export function CopyForm({ ctx, dispensing }: { ctx: RenderedContext; dispensing: string }) {
  const [s, act] = useActionState<RxFormState, FormData>(copyAction, {});
  const [purpose, setPurpose] = useState("arsip");
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Tujuan salinan" className="grid min-w-0 gap-3 print:hidden">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="dispensing" value={dispensing} />
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <Field label="Salinan ini untuk" className="max-w-md flex-[1_1_16rem]">{(c) => (
          <FormSelect {...c} name="purpose" value={purpose} onValueChange={setPurpose}>
            <option value="arsip">Arsip pasien</option>
            <option value="beli_lain">Beli obatnya di tempat lain</option>
          </FormSelect>
        )}</Field>
        <SubmitButton variant="outline">Catat Tujuan</SubmitButton>
      </div>
      {purpose === "beli_lain" && <p className={FIELD_HINT}>Sisa dan ulangan resep ini ditutup di klinik. Tidak bisa dibuka lagi.</p>}
      <FormNotice answer={s} />
    </form>
  );
}

const ASK = [["allergy", "Alergi baru atau reaksi kulit?"], ["pregnancy", "Sedang hamil, menyusui, atau merencanakan hamil?"], ["side_effects", "Keluhan atau efek samping dari obat ini?"]] as const;
export function PickupForm({ ctx, item, left, unit, early }: { ctx: RenderedContext; item: string; left: number; unit: string; early: string | null }) {
  const [s, act] = useActionState<RxFormState, FormData>(pickupAction, {});
  const [said, setSaid] = useState<Record<string, string>>({});
  if (s.ok) return <FormNotice answer={s} />;
  const changed = Object.values(said).includes("ya");
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Ambil sisa atau ulang resep" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="item" value={item} />
      <FieldGroup title="Tanyakan ke pasien" note="Ada yang berubah sejak pengambilan terakhir?">
        {ASK.map(([k, label]) => (
          <Field key={k} label={label}>{(c) => (
            <FormSelect {...c} name={k} required value={said[k] ?? ""} onValueChange={(v) => setSaid({ ...said, [k]: v })}>
              <option value="" disabled>Pilih jawaban</option>
              <option value="tidak">Tidak</option>
              <option value="ya">Ya</option>
            </FormSelect>
          )}</Field>
        ))}
      </FieldGroup>
      {changed && <p role="status" className="m-0 text-sm font-medium text-warning [overflow-wrap:anywhere]">Obat tidak diberikan dulu. Pasien kembali ke dokter.</p>}
      <Field label={`Jumlah (${unit})`} help={`Paling banyak ${left} ${unit}.`}>
        {(c) => <FormInput {...c} name="quantity" lock="digits" maxLength={6} required defaultValue={s.values?.quantity ?? String(left)} placeholder={`1 sampai ${left}`} />}
      </Field>
      {early && !changed && (
        <Field label="Alasan diambil lebih awal" help={`Obat sebelumnya diperkirakan masih ada. Pengambilan biasa mulai ${early}.`}>
          {(c) => <textarea {...c} name="early_reason" rows={2} required minLength={3} maxLength={300} defaultValue={s.values?.early_reason ?? ""} placeholder="Contoh: pasien akan bepergian dua minggu" className={FIELD_TEXTAREA} />}
        </Field>
      )}
      <FormNotice answer={s} />
      <SubmitButton size="lg" className="justify-self-end max-md:w-full">{changed ? "Kembalikan ke Dokter" : "Minta Tagihan"}</SubmitButton>
    </form>
  );
}

export function CancelPickupForm({ ctx, pickup, name }: { ctx: RenderedContext; pickup: string; name: string }) {
  const [s, act] = useActionState<RxFormState, FormData>(cancelPickupAction, {});
  return (
    <FormSheet label="Batalkan Permintaan" buttonLabel={`Batalkan permintaan ${name}`} note={`${name}. Belum ditagih, jadi tidak ada uang yang kembali.`} answer={s}>{(key, fresh) => (
      <form action={act} key={`x${s.n ?? 0}`} aria-label="Batalkan permintaan" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="pickup" value={pickup} />
        <Field label="Alasan">{(c) => <textarea {...c} name="reason" rows={2} required minLength={3} maxLength={300} defaultValue={s.values?.reason ?? ""} placeholder="Contoh: pasien tidak jadi mengambil" className={FIELD_TEXTAREA} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Batalkan Permintaan" />
      </form>
    )}</FormSheet>
  );
}

export type BatchChoice = { value: string; label: string };
const plus = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10);
/** An ingredient the patient is allergic to, by name only, as on the doctor's prescription. */
export function IngredientAllergy({ allergies, name }: { allergies: readonly string[]; name: string }) {
  const hit = allergiesInName(allergies, name);
  return hit.length === 0 ? null : <p role="alert" className="m-0 text-sm font-medium text-destructive [overflow-wrap:anywhere] @t2/page:col-span-2">{`Pasien alergi ${hit.join(", ")}. ${name} mungkin memicu alergi ini. Hubungi dokter sebelum membuat racikan.`}</p>;
}

export function CompoundForm({ ctx, dispensing, batches, today, days, forms, allergies = [] }: { ctx: RenderedContext; dispensing: string; batches: BatchChoice[]; today: string; days: number | null; forms: { form: string; proposal: number; maximum: number }[]; allergies?: string[] }) {
  const [s, act] = useActionState<RxFormState, FormData>(compoundAction, {});
  const [count, setCount] = useState(2);
  const [from, setFrom] = useState<Record<number, string>>({});
  const [named, setNamed] = useState<Record<number, string>>({});
  const [kind, setKind] = useState("");
  const [dry, setDry] = useState(false);
  const [useBy, setUseBy] = useState("");
  const [store, setStore] = useState("ruang");
  if (s.ok) return <FormNotice answer={s} />;
  const v = s.values ?? {};
  // P8: the form fills in the date, never past what it keeps; the pharmacist may change it
  const limit = forms.find((x) => x.form === (kind === "setengah_padat" && dry ? "salep_tanpa_air" : kind));
  const pick = (k: string, noWater: boolean) => {
    setKind(k); setDry(noWater);
    const f = forms.find((x) => x.form === (k === "setengah_padat" && noWater ? "salep_tanpa_air" : k));
    if (f) setUseBy(plus(today, f.proposal));
    if (k === "cair") setStore("dingin");
  };
  const long = !!limit && !!useBy && useBy > plus(today, limit.proposal);
  return (
    <form action={act} key={`r${s.n ?? 0}`} aria-label="Buat racikan" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="dispensing" value={dispensing} />
      <FieldGroup title="Bahan" note="Bahan dari stok langsung berkurang saat racikan dicatat. Bahan lain cukup ditulis namanya.">
        {Array.from({ length: count }, (_, i) => {
          const chosen = from[i] ?? v[`batch:${i}`];
          const other = chosen === "lain";
          const what = other ? named[i] ?? v[`name:${i}`] ?? "" : (batches.find((b) => b.value === chosen)?.label ?? "").split(", batch ")[0];
          return (
            <div key={i} role="group" aria-label={`Bahan ${i + 1}`} className="grid min-w-0 gap-3 border-t border-border pt-3 first-of-type:border-t-0 first-of-type:pt-0 @t2/page:grid-cols-[minmax(0,1fr)_10rem]">
              <Field label={`Bahan ${i + 1}`} optional={i > 0}>{(c) => (
                <FormCombobox {...c} name={`batch:${i}`} defaultValue={from[i] ?? v[`batch:${i}`] ?? ""} onValueChange={(x) => setFrom({ ...from, [i]: x })} searchPlaceholder="Cari bahan…">
                  <option value="">Pilih bahan</option>
                  <option value="lain">Bahan lain, tidak dari stok</option>
                  {batches.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
                </FormCombobox>
              )}</Field>
              <Field label="Jumlah" optional={i > 0}>{(c) => <FormInput {...c} name={`qty:${i}`} lock="none" inputMode="decimal" maxLength={13} defaultValue={v[`qty:${i}`] ?? ""} placeholder="Contoh: 2,5" />}</Field>
              {other && <Field label="Nama bahan">{(c) => <FormInput {...c} name={`name:${i}`} onChange={(e) => setNamed({ ...named, [i]: e.target.value })} lock="none" maxLength={120} defaultValue={v[`name:${i}`] ?? ""} placeholder="Contoh: Vaselin album" />}</Field>}
              {other && <Field label="Satuan">{(c) => <FormInput {...c} name={`unit:${i}`} lock="none" maxLength={20} defaultValue={v[`unit:${i}`] ?? ""} placeholder="Contoh: g" />}</Field>}
              <IngredientAllergy allergies={allergies} name={what} />
            </div>
          );
        })}
        {count < MAX_INGREDIENTS && <Button type="button" variant="outline" className="justify-self-start" onClick={() => setCount(count + 1)}>Tambah Bahan</Button>}
      </FieldGroup>
      <FieldGroup title="Etiket">
        <div className="grid min-w-0 gap-3 @t2/page:grid-cols-2">
          <Field label="Bentuk sediaan">{(c) => (
            <FormSelect {...c} name="form" required value={kind} onValueChange={(k) => pick(k, dry)}>
              <option value="" disabled>Pilih bentuk</option>
              {(["setengah_padat", "kering", "cair", "cair_pengawet"] as const).map((k) => <option key={k} value={k}>{FORM_LABEL[k]}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Batas pakai" help={limit ? `Usulan ${limit.proposal} hari, paling lama ${limit.maximum} hari, dan tidak melewati kedaluwarsa bahannya.` : "Terisi setelah bentuk sediaan dipilih."}>{(c) => <FormDatePicker {...c} key={`u${kind}${dry}`} name="use_by" required min={today} max={limit && plus(today, limit.maximum)} defaultValue={useBy} onValueChange={setUseBy} />}</Field>
          {kind === "setengah_padat" && (
            <label className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm @t2/page:col-span-2">
              <input type="checkbox" name="tanpa_air" defaultChecked={dry} onChange={(e) => pick(kind, e.target.checked)} className="size-5 shrink-0 accent-primary" /><span className="min-w-0">Salep tanpa air (dasar vaselin atau minyak saja)</span>
            </label>
          )}
          {long && <Field label="Alasan lebih lama dari usulan" className="@t2/page:col-span-2">{(c) => <FormInput {...c} name="use_by_reason" lock="none" required minLength={3} maxLength={200} defaultValue={v.use_by_reason ?? ""} placeholder="Contoh: dasar dari pabrik, stabil menurut lembar datanya" />}</Field>}
          {limit && !!days && days > limit.maximum && <p role="status" className="m-0 text-sm font-medium text-warning [overflow-wrap:anywhere] @t2/page:col-span-2">{`Lama pakainya ${days} hari, lebih panjang dari umur racikan ini. Kembali ke Rincian Penyerahan dan serahkan sebagian dulu.`}</p>}
          <Field label="Cara simpan">{(c) => (
            <FormSelect {...c} name="storage" required value={store} onValueChange={setStore}>
              <option value="ruang">Suhu ruang, di bawah 30°C</option>
              <option value="sejuk">Tempat sejuk, 8 sampai 15°C</option>
              <option value="dingin">Kulkas, 2 sampai 8°C</option>
            </FormSelect>
          )}</Field>
        </div>
      </FieldGroup>
      <FormNotice answer={s} />
      <SubmitButton size="lg" className="justify-self-end max-md:w-full" pendingLabel="Mencatat…">Catat Racikan</SubmitButton>
    </form>
  );
}
