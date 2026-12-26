"use client";
// Catat Tes Spot and Catat Hasil Tes Spot (CF-10), each in the shared sheet. No number, day or result is filled in beforehand.
import { useState } from "react";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import { COUNTED, fieldsOf, unitText } from "../../../modules/treatment/device-fields";
import type { TestSpots } from "../../../modules/treatment/test-spots";
import { PaperSheet } from "../pelimpahan/forms";
import { spotAction, spotResultAction } from "./test-spot-actions";

type Photos = { id: string; label: string }[];
type Typed = (name: string, first?: string) => string;
const PhotoField = ({ photos, typed }: { photos: Photos; typed: Typed }) => (
  <Field label="Foto" optional help={photos.length ? undefined : "Belum ada foto hari ini. Ambil dulu di Foto & Bandingkan bila ingin disertakan."}>{(c) => (
    <FormSelect {...c} name="photo" defaultValue={typed("photo")}>
      <option value="">Tanpa foto</option>
      {photos.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
    </FormSelect>
  )}</Field>
);

export function SpotForm({ ctx, visit, services, devices, photos, from, to, page }: { page: string; ctx: RenderedContext; visit: string; services: TestSpots["services"]; devices: TestSpots["devices"]; photos: Photos; from: string; to: string }) {
  return (
    <PaperSheet ctx={ctx} action={spotAction} label="Catat Tes Spot" hidden={{ visit, page: page }} note="Tulis yang benar-benar dipakai. Pada hari melihat hasil, pasien muncul di Telepon Pasien.">
      {(typed) => <SpotFields {...{ services, devices, photos, from, to, typed }} />}
    </PaperSheet>
  );
}
function SpotFields({ services, devices, photos, from, to, typed }: { services: TestSpots["services"]; devices: TestSpots["devices"]; photos: Photos; from: string; to: string; typed: Typed }) {
  const [device, setDevice] = useState(typed("device", devices.length === 1 ? devices[0].id : ""));
  const [row, setRow] = useState({ area: "", values: {} as Record<string, string>, other: "" });
  const type = devices.find((d) => d.id === device)?.type ?? "";
  const list = fieldsOf(type).filter((x) => !COUNTED.includes(x.key));
  return (
    <div className="@container grid min-w-0 gap-4">
      <input type="hidden" name="type" value={type} /><input type="hidden" name="areas" value={JSON.stringify([{ id: 0, ...row, confirmed: false }])} />
      <Field label="Layanan">{(c) => (
        <FormSelect {...c} name="service" required defaultValue={typed("service", services.length === 1 ? services[0].version_id : "")}>
          <option value="" disabled>Pilih layanan</option>
          {services.map((x) => <option key={x.version_id} value={x.version_id}>{x.name}</option>)}
        </FormSelect>
      )}</Field>
      <Field label="Alat">{(c) => (
        <FormSelect {...c} name="device" required value={device} onValueChange={(d) => { setDevice(d); setRow({ ...row, values: {} }); }}>
          <option value="" disabled>Pilih alat</option>
          {devices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </FormSelect>
      )}</Field>
      <Field label="Area yang dites">{(c) => <input {...c} required minLength={2} maxLength={120} value={row.area} onChange={(e) => setRow({ ...row, area: e.target.value })} placeholder="Contoh: Belakang telinga kiri" className={FIELD_INPUT} />}</Field>
      {list.length > 0 && (
        <div className="grid min-w-0 grid-cols-2 items-start gap-3">
          {list.map((x) => (
            <Field key={x.key} label={x.unit && x.unit !== x.label.toLowerCase() ? `${x.label} (${unitText(x.unit)})` : x.label}>{(c) => (
              <FormInput {...c} lock={x.decimals ? "decimal" : "digits"} maxLength={10} value={row.values[x.key] ?? ""} onChange={(e) => setRow({ ...row, values: { ...row.values, [x.key]: e.target.value } })} />
            )}</Field>
          ))}
        </div>
      )}
      <Field label="Setelan lain" optional>{(c) => <input {...c} minLength={2} maxLength={120} value={row.other} onChange={(e) => setRow({ ...row, other: e.target.value })} placeholder="Contoh: Satu tembakan, tanpa pendingin" className={FIELD_INPUT} />}</Field>
      <Field label="Hari melihat hasilnya" help="Pilih sesuai kebiasaan dokter di klinik ini.">{(c) => <FormDatePicker {...c} name="look_on" required min={from} max={to} defaultValue={typed("look_on")} />}</Field>
      <PhotoField photos={photos} typed={typed} />
    </div>
  );
}

const RESULTS = [{ value: "safe", label: "Aman" }, { value: "other_settings", label: "Ulang, setelan lain" }, { value: "postponed", label: "Tunda" }];
export function SpotResultForm({ ctx, spot, name, seen, photos, page }: { page: string; ctx: RenderedContext; spot: string; name: string; seen: string | null; photos: Photos }) {
  const label = seen ? "Ubah Hasil" : "Catat Hasil";
  return (
    <PaperSheet ctx={ctx} action={spotResultAction} label={label} name={`${label} tes spot ${name}`} hidden={{ spot, page: page, seen: seen ?? "" }} note={seen ? "Hasil baru disimpan di samping yang lama." : "Tulis yang terlihat hari ini di area tes."}>
      {(typed) => <ResultFields photos={photos} typed={typed} />}
    </PaperSheet>
  );
}
function ResultFields({ photos, typed }: { photos: Photos; typed: Typed }) {
  const [result, setResult] = useState(typed("result"));
  const must = result === "other_settings" || result === "void";
  return (
    <>
      <Field label="Hasil">{(c) => <FormSegmented {...c} name="result" allowEmpty value={result} onValueChange={setResult} options={[...RESULTS, { value: "void", label: "Salah catat" }]} className="grid grid-cols-2" />}</Field>
      <Field label={result === "other_settings" ? "Setelan berikutnya" : result === "void" ? "Apa yang keliru" : "Keterangan"} optional={!must}>{(c) => <input {...c} name="note" required={must} minLength={3} maxLength={300} defaultValue={typed("note")} placeholder={result === "other_settings" ? "Contoh: Turunkan energi" : "Contoh: Kemerahan hilang dalam satu hari"} className={FIELD_INPUT} />}</Field>
      <PhotoField photos={photos} typed={typed} />
    </>
  );
}
