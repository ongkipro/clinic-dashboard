"use client";
// Alat dan setelan of a treatment (0231, 0487; CLINICAL-22, C12): fields per device type, several areas in one sheet, big enough for a gloved finger. What was
// used at the last session of this patient with the same treatment and device stands on top; "Isi dari Sesi Lalu" copies it and every copied area waits
// for its tick. The app itself never names a number, and shots are counted anew.
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT_CLINICAL } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { DeviceLine, RoomNotes } from "../../../modules/safety/delegation";
import { COUNTED, fieldsOf, typedValue, unitText } from "../../../modules/treatment/device-fields";
import { PaperSheet } from "../pelimpahan/forms";
import { date } from "../pelimpahan/labels";
import { deviceLineAction } from "./device-actions";
import type { AreaRow } from "./device-areas";
import { OUTCOME_LABEL } from "./labels";

type Item = RoomNotes["items"][number];
type P = { devices: RoomNotes["devices"]; previous: Item["previous"]; fix?: DeviceLine };
export function DeviceForm({ ctx, execution, name, ...p }: P & { ctx: RenderedContext; execution: string; name: string }) {
  return (
    <PaperSheet ctx={ctx} action={deviceLineAction} label={p.fix ? "Koreksi" : "Catat Alat dan Setelan"} name={p.fix ? `Koreksi setelan ${p.fix.device}, ${p.fix.area}` : `Catat alat dan setelan ${name}`} hidden={{ execution, ...(p.fix ? { corrects: p.fix.id } : {}) }}
      note={p.fix ? "Koreksi disimpan sebagai catatan baru. Catatan lama tetap tersimpan." : "Tulis yang benar-benar dipakai hari ini, satu bagian per area."}>{(typed) => <DeviceFields {...p} typed={typed} />}</PaperSheet>
  );
}

const typedOf = (fields?: Record<string, string> | null, without: string[] = []) => Object.fromEntries(Object.entries(fields ?? {}).filter(([k]) => k !== "lain" && !without.includes(k)).map(([k, v]) => [k, typedValue(v)]));
const empty = (id: number): AreaRow => ({ id, area: "", values: {}, other: "", confirmed: false });
function DeviceFields({ devices, previous, fix, typed }: P & { typed: (name: string, first?: string) => string }) {
  const choices: RoomNotes["devices"] = fix && !devices.some((d) => d.id === fix.device_id) ? [...devices, { id: fix.device_id, label: fix.device, overdue: false }] : devices;
  const [device, setDevice] = useState(typed("device", fix?.device_id ?? (choices.length === 1 ? choices[0].id : "")));
  // A line written as text is corrected as text would be: its words stand in "Setelan lain" until the numbers are typed.
  const [rows, setRows] = useState<AreaRow[]>([fix ? { ...empty(0), area: fix.area, values: typedOf(fix.fields), other: fix.fields ? fix.fields.lain ?? "" : fix.settings } : empty(0)]);
  const [next, setNext] = useState(1);
  const chosen = choices.find((d) => d.id === device);
  const list = fieldsOf(chosen?.type);
  const before = previous.filter((x) => x.device_id === device); // every area of that session
  const last = before[0];
  const usable = fix ? [] : before.filter((x) => list.length === 0 || x.fields);
  const blank = rows.every((r) => !r.area && !r.other && Object.values(r.values).every((v) => !v));
  const set = (row: number, change: Partial<AreaRow>) => setRows((all) => all.map((r) => (r.id === row ? { ...r, ...change } : r)));
  const copy = () => {
    const taken = usable.map((x, i): AreaRow => ({ id: next + i, area: x.area, values: typedOf(x.fields, COUNTED), other: x.fields ? x.fields.lain ?? "" : x.settings, from: x.id, confirmed: false }));
    setRows((blank ? taken : [...rows, ...taken]).slice(0, 12));
    setNext(next + usable.length);
  };
  // The next area starts from what was just typed for the one before it, except its name and what is counted.
  const add = () => {
    const l = rows.at(-1);
    setRows([...rows, { ...empty(next), values: Object.fromEntries(Object.entries(l?.values ?? {}).filter(([k]) => !COUNTED.includes(k))), other: l?.other ?? "", ...(l?.from ? { from: l.from } : {}) }]);
    setNext(next + 1);
  };
  return (
    <div className="@container grid min-w-0 gap-4">
      <input type="hidden" name="areas" value={JSON.stringify(rows)} />
      <input type="hidden" name="type" value={chosen?.type ?? ""} />
      <Field label="Alat">{(c) => (
        <FormSelect {...c} clinical name="device" required value={device} onValueChange={(d) => { setDevice(d); if (rows.some((r) => r.from)) setRows([empty(next)]); setNext(next + 1); }}>
          <option value="" disabled>Pilih alat</option>
          {choices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        </FormSelect>
      )}</Field>
      {chosen?.down && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">Alat ini dilaporkan tidak bisa dipakai. Pastikan alat yang dipilih benar.</p>}
      {chosen?.overdue && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">Kalibrasi atau perawatan alat ini sudah lewat jatuh tempo. Tanyakan manajer sebelum memakainya.</p>}
      {last && !fix && (
        <section aria-label="Setelan sesi lalu" className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-muted/35 px-4 py-3 text-sm [overflow-wrap:anywhere]">
          <p className="m-0 font-medium">{`Sesi lalu ${date(last.at)}, bukan anjuran`}</p>
          <ul aria-label="Setelan sesi lalu per area" className="m-0 grid min-w-0 list-none gap-1 p-0 text-muted-foreground">{before.map((x) => <li key={x.id}>{`${x.area}: ${unitText(x.settings)}`}</li>)}</ul>
          {last.outcome && last.outcome !== "completed" && <p className="m-0 text-warning">{`Sesi itu ${OUTCOME_LABEL[last.outcome].toLowerCase()}${last.stop_reason ? `. ${last.stop_reason}` : ""}`}</p>}
          {usable.length > 0 && !rows.some((r) => r.from) && <Button type="button" variant="outline" className="min-h-[var(--target-clinical)] justify-self-start" onClick={copy}>Isi dari Sesi Lalu</Button>}
        </section>
      )}
      {device && rows.map((r, i) => (
        <fieldset key={r.id} className="m-0 grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border p-4">
          <legend className="sr-only">{`Area ${i + 1}`}</legend>
          <div className="flex min-w-0 items-end gap-2">
            <Field label={rows.length > 1 ? `Area ${i + 1}` : "Area"} className="flex-1">{(c) => <input {...c} required minLength={2} maxLength={120} value={r.area} onChange={(e) => set(r.id, { area: e.target.value })} placeholder="Contoh: Pipi kanan" className={FIELD_INPUT_CLINICAL} />}</Field>
            {rows.length > 1 && <Button type="button" variant="ghost" className="min-h-[var(--target-clinical)]" aria-label={`Hapus area ${r.area || i + 1}`} onClick={() => setRows(rows.filter((x) => x.id !== r.id))}>Hapus</Button>}
          </div>
          {list.length > 0 && (
            <div className="grid min-w-0 grid-cols-2 items-start gap-3 @min-[40rem]:grid-cols-3">
              {list.map((x) => (
                <Field key={x.key} label={x.unit && x.unit !== x.label.toLowerCase() ? `${x.label} (${unitText(x.unit)})` : x.label}>{(c) => (
                  <FormInput {...c} lock={x.decimals ? "decimal" : "digits"} maxLength={10} value={r.values[x.key] ?? ""} onChange={(e) => set(r.id, { values: { ...r.values, [x.key]: e.target.value } })} className={FIELD_INPUT_CLINICAL} />
                )}</Field>
              ))}
            </div>
          )}
          <Field label={list.length > 0 ? "Setelan lain" : "Setelan alat"} optional={list.length > 0} help={list.length > 0 ? undefined : "Program dan lama waktu, seperti di layar alat."}>{(c) => (
            <input {...c} required={list.length === 0} minLength={2} maxLength={list.length > 0 ? 120 : 300} value={r.other} onChange={(e) => set(r.id, { other: e.target.value })} placeholder={list.length > 0 ? "Contoh: Mode dan jumlah lintasan" : "Contoh: Program 2, 15 menit"} className={FIELD_INPUT_CLINICAL} />
          )}</Field>
          {r.from && (
            <label className="flex min-h-[var(--target-clinical)] min-w-0 cursor-pointer items-center gap-3 rounded-lg border border-warning/40 bg-warning-soft px-3 text-sm font-medium">
              <input type="checkbox" required defaultChecked={r.confirmed} onChange={(e) => set(r.id, { confirmed: e.target.checked })} className="size-5 shrink-0 accent-primary" />
              <span className="min-w-0">Ini yang dipakai hari ini. Angka disalin dari sesi lalu.</span>
            </label>
          )}
        </fieldset>
      ))}
      {device && !fix && rows.length < 12 && <Button type="button" variant="outline" className="min-h-[var(--target-clinical)] justify-self-start" onClick={add}>Tambah Area</Button>}
    </div>
  );
}
