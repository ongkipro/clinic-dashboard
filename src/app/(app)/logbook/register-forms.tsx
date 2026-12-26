"use client";
// The forms of the emergency kit, the temperatures and the stored waste (0227; CLINICAL-30, STOCK-24), on the sheet of the other logbook forms.
import { useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { KIT_PROPOSAL } from "../../../modules/treatment/starting-values";
import type { Entry, PatientOption, TemperaturePlace } from "../../../modules/safety/safety";
import { useTyped } from "../keluhan/typed";
import { kitListAction, type LogFormState, placeAction } from "./actions";
import { type Common, EntrySheet } from "./forms";
import { limits, PLACE_KIND, SLOT, STORAGE, tenthsText, WASTE } from "./labels";

const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2";
type Typed = (name: string, first?: string) => string;
type Mine = Common & { fix?: Entry };

const When = ({ label, typed, fix, today }: { label: string; typed: Typed; fix?: Entry; today: string }) => (
  <Field label={label}>{(c) => <FormDatePicker {...c} name="performed_on" defaultValue={typed("performed_on", fix?.performed_on.slice(0, 10) ?? today)} max={today} required />}</Field>
);
function Choice({ label, name, value, options }: { label: string; name: string; value: string; options: { value: string; label: string }[] }) {
  const id = useId();
  return (
    <div className="grid min-w-0 content-start gap-1">
      <span id={id} className={FIELD_LABEL}>{label}</span>
      <FormSegmented name={name} required defaultValue={value} aria-labelledby={id} options={options} />
    </div>
  );
}
const yes = (v: boolean | undefined, first = "") => (v === undefined ? first : v ? "yes" : "no");

export function StoredWasteForm({ today, fix, ...p }: Mine) {
  return (
    <EntrySheet {...p} second label="Catat Limbah Disimpan" name="Catat limbah disimpan" fix={fix} fixName="catatan limbah disimpan" example="Berat salah ketik">{(typed) => (
      <>
        <input type="hidden" name="kind" value="waste_stored" />
        <div className={grid2}>
          <When label="Tanggal mulai disimpan" typed={typed} fix={fix} today={today} />
          <Field label="Kategori">{(c) => (
            <FormSelect {...c} name="waste_category" required defaultValue={typed("waste_category", fix?.waste_category)}>
              <option value="" disabled>Pilih kategori</option>
              {Object.entries(WASTE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Jumlah (gram)">{(c) => <FormInput {...c} lock="digits" name="quantity_grams" required defaultValue={typed("quantity_grams", fix?.quantity_grams?.toString())} placeholder="Contoh: 1500" />}</Field>
          <Field label="Cara menyimpan" help="Batas simpan dihitung dari kategori dan cara menyimpan.">{(c) => (
            <FormSelect {...c} name="storage" required defaultValue={typed("storage", fix?.storage ?? "normal")}>
              {Object.entries(STORAGE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </FormSelect>
          )}</Field>
        </div>
      </>
    )}</EntrySheet>
  );
}

export function KitCheckForm({ today, fix, contents, ...p }: Mine & { contents?: string }) {
  return (
    <EntrySheet {...p} label="Periksa Kit" name="Periksa kit darurat" fix={fix} fixName="pemeriksaan kit darurat" example="Tanggal kedaluwarsa salah ketik">{(typed) => <KitCheckFields typed={typed} fix={fix} today={today} contents={contents} />}</EntrySheet>
  );
}
/** One tick per line of the kit's own list: ticked is "there and not past its date". What is not ticked is written down as missing; without a list, or for a correction, the two choices. */
function KitCheckFields({ typed, fix, today, contents }: { typed: Typed; fix?: Entry; today: string; contents?: string }) {
  const all = (contents ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
  const lines = fix || all.length < 2 ? [] : all; // a list typed as one sentence cannot be ticked line by line
  const [there, setThere] = useState<string[]>([]);
  const missing = lines.filter((x) => !there.includes(x));
  const [own, setOwn] = useState<string | null>(null);
  return (
    <>
      <input type="hidden" name="kind" value="emergency_kit" /><input type="hidden" name="event" value="check" />
      {lines.length > 0 && <>
        <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0">
          <legend className={`${FIELD_LABEL} mb-1`}>Centang yang ada dan tidak kedaluwarsa</legend>
          {lines.map((x, n) => (
            <label key={`${n}${x}`} className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-start gap-2.5 text-sm">
              <input type="checkbox" defaultChecked={there.includes(x)} onChange={(e) => setThere(e.target.checked ? [...there, x] : there.filter((y) => y !== x))} className="mt-0.5 size-5 shrink-0 accent-primary" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{x}</span>
            </label>
          ))}
        </fieldset>
        <p role="status" className="m-0 text-sm text-muted-foreground">{missing.length === 0 ? "Isi kit lengkap." : `${missing.length} dari ${lines.length} belum dicentang, dicatat sebagai kurang.`}</p>
        <input type="hidden" name="complete" value={missing.length === 0 ? "yes" : "no"} />
      </>}
      {lines.length === 0 && contents && <p className="m-0 whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Isi yang harus ada: ${contents}`}</p>}
      <div className={grid2}>
        <When label="Tanggal diperiksa" typed={typed} fix={fix} today={today} />
        <Field label="Kedaluwarsa terdekat (opsional)">{(c) => <FormDatePicker {...c} name="nearest_expiry" defaultValue={typed("nearest_expiry", fix?.nearest_expiry?.slice(0, 10))} />}</Field>
        {lines.length === 0 && <Choice label="Isi lengkap?" name="complete" value={typed("complete", yes(fix?.kit_complete))} options={[{ value: "yes", label: "Lengkap" }, { value: "no", label: "Ada yang kurang" }]} />}
        <Choice label="Segel utuh?" name="sealed" value={typed("sealed", yes(fix?.kit_sealed))} options={[{ value: "yes", label: "Utuh" }, { value: "no", label: "Tidak utuh" }]} />
      </div>
      {lines.length > 0
        ? <Field label="Yang kurang atau diganti" help="Terisi dari yang belum dicentang. Bisa Anda ubah.">{(c) => <input {...c} name="items" maxLength={500} value={own ?? missing.map((x) => x.split(":")[0]).join(", ").slice(0, 500)} onChange={(e) => setOwn(e.target.value)} placeholder="Contoh: Adrenalin 1 ampul" className={FIELD_INPUT} />}</Field>
        : <Field label="Yang kurang atau diganti" help="Wajib diisi bila ada yang kurang.">{(c) => <input {...c} name="items" maxLength={500} defaultValue={typed("items", fix?.items)} placeholder="Contoh: Adrenalin 1 ampul" className={FIELD_INPUT} />}</Field>}
    </>
  );
}

export function KitOpenedForm({ today, fix, patients, second = true, ...p }: Mine & { patients: PatientOption[]; second?: boolean }) {
  const own = fix?.patient_id && !patients.some((x) => x.patient_id === fix.patient_id) ? [{ patient_id: fix.patient_id, name: fix.patient_name ?? "Pasien sebelumnya", mrn: "" }] : [];
  const choices = [...new Map([...own, ...patients].map((x) => [x.patient_id, x])).values()];
  return (
    <EntrySheet {...p} second={second} label="Kit Dibuka" name="Catat kit darurat dibuka" fix={fix} fixName="catatan kit dibuka" example="Nama obat salah ketik">{(typed) => (
      <>
        <input type="hidden" name="kind" value="emergency_kit" /><input type="hidden" name="event" value="opened" />
        <p className="m-0 text-sm text-muted-foreground">Apoteker dan Penanggung Jawab Klinik langsung diberi tahu.</p>
        <div className={grid2}>
          <When label="Tanggal dibuka" typed={typed} fix={fix} today={today} />
          {choices.length > 0 && (
            <Field label="Pasien (opsional)">{(c) => (
              <FormCombobox {...c} name="patient" defaultValue={typed("patient", fix?.patient_id)} searchPlaceholder="Cari pasien…">
                <option value="">Tanpa pasien</option>
                {choices.map((x) => <option key={x.patient_id} value={x.patient_id}>{[x.name, x.mrn].filter(Boolean).join(" · ")}</option>)}
              </FormCombobox>
            )}</Field>
          )}
        </div>
        <Field label="Yang dipakai">{(c) => <input {...c} name="items" required minLength={2} maxLength={500} defaultValue={typed("items", fix?.items)} placeholder="Contoh: Adrenalin 1 ampul, spuit 1 ml" className={FIELD_INPUT} />}</Field>
      </>
    )}</EntrySheet>
  );
}

export function KitDecisionForm({ today, fix, ...p }: Mine) {
  return (
    <EntrySheet {...p} label="Catat Keputusan Hari Ini" name="Keputusan kit darurat hari ini" noteLabel={fix ? undefined : "Alasan"} fix={fix} fixName="keputusan kit darurat" example="Pilihan salah">{(typed) => (
      <>
        <input type="hidden" name="kind" value="emergency_kit" /><input type="hidden" name="event" value="decision" />
        <input type="hidden" name="performed_on" value={fix?.performed_on.slice(0, 10) ?? today} />
        <Choice label="Tindakan suntik dan laser hari ini" name="continue" value={typed("continue", yes(fix?.kit_continue))} options={[{ value: "yes", label: "Tetap berjalan" }, { value: "no", label: "Ditunda" }]} />
      </>
    )}</EntrySheet>
  );
}

export function TemperatureForm({ today, places, fix, ...p }: Mine & { places: TemperaturePlace[] }) {
  const choices = places.filter((x) => x.active || x.id === fix?.place_id);
  return (
    <EntrySheet {...p} label="Catat Suhu" name="Catat suhu penyimpanan" fix={fix} fixName={`catatan suhu ${fix?.place_name ?? ""}`.trim()} example="Angka salah ketik">{(typed) => (
      <>
        <input type="hidden" name="kind" value="temperature" />
        <div className={grid2}>
          <Field label="Tempat">{(c) => (
            <FormSelect {...c} name="place" required defaultValue={typed("place", fix?.place_id ?? (choices.length === 1 ? choices[0].id : ""))}>
              <option value="" disabled>Pilih tempat</option>
              {choices.map((x) => <option key={x.id} value={x.id}>{`${x.name}, ${limits(x.low, x.high)}`}</option>)}
            </FormSelect>
          )}</Field>
          <When label="Tanggal" typed={typed} fix={fix} today={today} />
          <Choice label="Waktu" name="slot" value={typed("slot", fix?.slot)} options={Object.entries(SLOT).map(([value, label]) => ({ value, label }))} />
          <Degree label="Suhu sekarang (°C)" name="now" value={typed("now", tenthsText(fix?.temp_now))} example="5" />
          <Degree label="Paling rendah sejak catatan terakhir (°C)" name="low" value={typed("low", tenthsText(fix?.temp_low))} example="3,5" />
          <Degree label="Paling tinggi sejak catatan terakhir (°C)" name="high" value={typed("high", tenthsText(fix?.temp_high))} example="7" />
        </div>
      </>
    )}</EntrySheet>
  );
}
const Degree = ({ label, name, value, example, required = true, help }: { label: string; name: string; value: string; example: string; required?: boolean; help?: string }) => (
  <Field label={label} help={help}>{(c) => <input {...c} name={name} required={required} maxLength={5} autoComplete="off" defaultValue={value} placeholder={`Contoh: ${example}`} className={FIELD_INPUT} />}</Field>
);

// A place whose temperature is read. The limits start at what the reference allows; the pharmacist fills in what the label of the medicine asks.
const FIRST: Record<string, [string, string]> = { fridge: ["2", "8"], room: ["", "25"], freezer: ["", "-15"] };
export function PlaceForm({ ctx, branch, place }: Pick<Common, "ctx" | "branch"> & { place?: TemperaturePlace }) {
  const { s, act, typed, sent } = useTyped<LogFormState>(placeAction);
  return (
    <FormSheet label={place ? "Ubah" : "Tambah Tempat"} buttonLabel={place ? `Ubah ${place.name}` : undefined} note="Batas suhu diisi apoteker sesuai label obat. Perubahan berlaku untuk catatan berikutnya." answer={s}>{(key, fresh) => (
      <form action={act} aria-label={place ? `Ubah ${place.name}` : "Tambah tempat penyimpanan"} className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} /><input type="hidden" name="branch" value={branch} />{key}
        {place && <><input type="hidden" name="id" value={place.id} /><input type="hidden" name="place_kind" value={place.kind} /></>}
        <PlaceFields place={place} typed={typed} />
        {place && (
          <label className="flex min-h-[var(--target)] items-center gap-3 text-sm">
            <input type="checkbox" name="active" value="on" defaultChecked={sent ? sent.get("active") === "on" : place.active} className="size-5 accent-primary" />
            <span>Masih dipakai</span>
          </label>
        )}
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
function PlaceFields({ place, typed }: { place?: TemperaturePlace; typed: Typed }) {
  const [kind, setKind] = useState(place?.kind ?? typed("place_kind", "fridge"));
  const [low, high] = place ? [tenthsText(place.low), tenthsText(place.high)] : FIRST[kind] ?? ["", ""];
  return (
    <div className={grid2}>
      <Field label="Nama tempat">{(c) => <input {...c} name="name" required minLength={2} maxLength={80} defaultValue={typed("name", place?.name)} placeholder="Contoh: Kulkas obat ruang 1" className={FIELD_INPUT} />}</Field>
      {!place && (
        <Field label="Jenis">{(c) => (
          <FormSelect {...c} name="place_kind" required value={kind} onValueChange={setKind}>
            {Object.entries(PLACE_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </FormSelect>
        )}</Field>
      )}
      <Degree key={`l${kind}`} label="Batas bawah (°C, opsional)" name="low" value={typed("low", low)} example="2" required={false} />
      <Degree key={`h${kind}`} label="Batas atas (°C, opsional)" name="high" value={typed("high", high)} example="8" required={false}
        help={kind === "room" ? "Ruang obat di klinik paling panas 25°C. Pakai 30°C hanya untuk tempat yang isinya berlabel 30°C." : "Isi paling sedikit satu batas."} />
    </div>
  );
}

export function KitListForm({ ctx, branch, list }: Pick<Common, "ctx" | "branch"> & { list: { place: string; contents: string } | null }) {
  const { s, act, typed } = useTyped<LogFormState>(kitListAction);
  const [contents, setContents] = useState(list?.contents ?? "");
  return (
    <FormSheet label={list ? "Ubah Daftar Isi" : "Isi Daftar Kit"} note="Isi ditentukan dokter penanggung jawab bersama apoteker. Daftar lama tetap tersimpan." answer={s}>{(key, fresh) => (
      <form action={act} aria-label="Daftar isi kit darurat" className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} /><input type="hidden" name="branch" value={branch} />{key}
        <Field label="Tempat kit">{(c) => <input {...c} name="place" required minLength={2} maxLength={120} defaultValue={typed("place", list?.place)} placeholder="Contoh: Lemari ruang tindakan 1" className={FIELD_INPUT} />}</Field>
        <Field label="Isi kit">{(c) => <textarea {...c} name="contents" required minLength={3} maxLength={2000} rows={10} value={contents} onChange={(e) => setContents(e.target.value)} placeholder="Tulis satu isi per baris beserta jumlahnya" className={FIELD_TEXTAREA} />}</Field>
        {!contents.trim() && <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setContents(KIT_PROPOSAL.contents)}>Pakai Contoh Isi</Button>}
        {contents === KIT_PROPOSAL.contents && <p className="m-0 text-sm text-muted-foreground">Contoh ini untuk satu orang dewasa sampai ambulans datang. Sesuaikan jumlahnya bersama dokter dan apoteker.</p>}
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
