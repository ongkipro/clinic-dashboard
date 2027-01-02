"use client";
// Alat dan setelan of a treatment (0231, 0487; CLINICAL-22, C12): fields per device type, several areas in one sheet, big enough for a gloved finger. What was
// used at the last session of this patient with the same treatment and device stands on top; "Isi dari Sesi Lalu" copies it and every copied area waits
// for its tick. The app itself never names a number, and shots are counted anew. A strength of twice or half the last session is asked once (0678, ENG-03).
import { useEffect, useId, useRef, useState } from "react";
import { flushSync, useFormStatus } from "react-dom";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT_CLINICAL } from "../../../components/ui/form-styles";
import { Notice } from "../../../components/ui/notice";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { DeviceLine, RoomNotes } from "../../../modules/safety/delegation";
import { COUNTED, fieldsOf, sameAsk, storedValue, STRENGTH, strengthAsk, type StrengthRef, typedValue, unitText, wordsOf } from "../../../modules/treatment/device-fields";
import { useSaid } from "../keluhan/typed";
import { PaperSheet } from "../pelimpahan/forms";
import { date } from "../pelimpahan/labels";
import { deviceCountsAction, deviceLineAction } from "./device-actions";
import { type AreaRow, TYPE_CHANGED } from "./device-areas";
import { CLINICAL_CONTROL, OUTCOME_LABEL } from "./labels";

type Item = RoomNotes["items"][number];
type P = { devices: RoomNotes["devices"]; previous: Item["previous"]; strength: StrengthRef[]; fix?: DeviceLine };
export function DeviceForm({ ctx, execution, name, first, ...p }: P & { ctx: RenderedContext; execution: string; name: string; /** it runs and nothing is written yet: the sheet can be filled in before the first shot */ first?: boolean }) {
  const label = first ? "Catat Setelan Dulu" : "Catat Alat dan Setelan";
  return (
    <PaperSheet ctx={ctx} action={deviceLineAction} label={p.fix ? "Koreksi" : label} name={p.fix ? `Koreksi setelan ${p.fix.device}, ${p.fix.area}` : `${label} ${name}`} hidden={{ execution, ...(p.fix ? { corrects: p.fix.id } : {}) }}
      note={p.fix ? "Koreksi disimpan sebagai catatan baru. Catatan lama tetap tersimpan." : first ? "Isi sebelum alat dipakai, satu bagian per area. Jumlah tembakan atau garis bisa diisi nanti." : "Tulis yang benar-benar dipakai hari ini, satu bagian per area."}>{(typed) => <DeviceFields {...p} typed={typed} />}</PaperSheet>
  );
}

/** One button for the shots or lines that were not known yet: every such area with its count alone, so nothing else can change. */
export function CountsForm({ ctx, execution, name, lines }: { ctx: RenderedContext; execution: string; name: string; lines: DeviceLine[] }) {
  const say = useAnnounce();
  const act = useSaid(async (p: Parameters<typeof deviceCountsAction>[0], f: FormData) => { // the last count takes the button away, and so does a last area that is refused
    const answer = await deviceCountsAction(p, f);
    if (answer.error === TYPE_CHANGED) say(TYPE_CHANGED);
    return answer;
  });
  const open = lines.flatMap((l) => { const count = l.fields && fieldsOf(l.type).find((x) => COUNTED.includes(x.key)); return count && !l.fields![count.key] && l.settings === wordsOf(l.type, l.fields!) ? [{ l, count }] : []; });
  if (open.length === 0) return null;
  const label = open.every((x) => x.count.key === "garis") ? "Isi Garis" : "Isi Tembakan";
  return (
    <PaperSheet ctx={ctx} action={act} label={label} name={`${label} ${name}`} hidden={{ execution }} note="Setelan tetap seperti yang dicatat. Area yang belum selesai boleh dikosongkan.">{(typed) => (
      <div className="grid min-w-0 gap-4">{open.map(({ l, count }) => (
        <Field key={l.id} label={`${count.label}, ${l.area}`} help={`${l.device}: ${unitText(l.settings)}`}>{(c) => <FormInput {...c} name={`count:${l.id}`} lock="digits" maxLength={10} defaultValue={typed(`count:${l.id}`)} className={FIELD_INPUT_CLINICAL} />}</Field>
      ))}</div>
    )}</PaperSheet>
  );
}

const typedOf = (fields?: Record<string, string> | null, without: string[] = []) => Object.fromEntries(Object.entries(fields ?? {}).filter(([k]) => k !== "lain" && !without.includes(k)).map(([k, v]) => [k, typedValue(v)]));
const empty = (id: number): AreaRow => ({ id, area: "", values: {}, other: "", confirmed: false });
function DeviceFields({ devices, previous, strength, fix, typed }: P & { typed: (name: string, first?: string) => string }) {
  const choices: RoomNotes["devices"] = fix && !devices.some((d) => d.id === fix.device_id) ? [...devices, { id: fix.device_id, label: fix.device, overdue: false, type: fix.type }] : devices;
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
  const power = list.find((x) => x.key === STRENGTH[chosen?.type ?? ""]?.key);
  const compared = (r: AreaRow) => JSON.stringify([r.area, ...[power?.key, STRENGTH[chosen?.type ?? ""]?.head].map((k) => (k ? r.values[k] ?? "" : ""))]);
  // "4" on the way to "41" is no answer yet: the question follows what was typed after a short rest, or at once when it is sent. `calm`: the rows as they last rested.
  const [calm, setCalm] = useState(rows);
  // The tick and the rest belong to this number in this area with this head, and go with any of them: a number that comes back waits and is asked again.
  const set = (row: number, change: Partial<AreaRow>) => {
    const same = rows.some((r) => r.id === row && compared({ ...r, ...change }) === compared(r));
    setRows((all) => all.map((r) => (r.id === row ? { ...r, ...change, ...(same ? {} : { checked: undefined }) } : r)));
    if (!same) setCalm((all) => all.filter((r) => r.id !== row));
  };
  const askOf = (r: AreaRow) => strengthAsk(strength, device, chosen?.type, r.area, Object.fromEntries(list.flatMap((x) => { const v = storedValue(x, (r.values[x.key] ?? "").trim()); return v ? [[x.key, v]] : []; })));
  const posted = rows.map((r) => ({ ...r, checked: sameAsk(r.checked, askOf(r)) ? r.checked : undefined }));
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const { pending } = useFormStatus();
  const sent = useRef<{ rows: AreaRow[]; strength: StrengthRef[] } | null>(null);
  useEffect(() => {
    const form = box.current!.closest("form")!;
    const rest = () => setTimeout(() => {
      if (form.querySelector("button:active")) timer = rest(); // a box that grows now would push the button away from the press
      else setCalm(rows);
    }, 600);
    let timer = rest();
    const submit = (e: Event) => {
      flushSync(() => setCalm(rows));
      if (form.reportValidity()) sent.current = { rows, strength }; else e.preventDefault();
    };
    form.addEventListener("submit", submit);
    // Refused because the earlier value changed: the page was read again, and the focus goes to the new question.
    const again = sent.current?.rows === rows && sent.current.strength !== strength;
    if (!pending) sent.current = null; // answered: a later reading of the page moves no focus
    const focus = again ? setTimeout(() => form.reportValidity()) : undefined;
    return () => { clearTimeout(timer); clearTimeout(focus); form.removeEventListener("submit", submit); };
  }, [rows, strength, pending]);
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
    <div ref={box} className="@container grid min-w-0 gap-4">
      <input type="hidden" name="areas" value={JSON.stringify(posted)} />
      <input type="hidden" name="type" value={chosen?.type ?? ""} />
      <Field label="Alat">{(c) => (
        <FormSelect {...c} clinical name="device" required value={device} onValueChange={(d) => { setDevice(d); setRows(rows.some((r) => r.from) ? [empty(next)] : rows.map((r) => ({ ...r, checked: undefined }))); setNext(next + 1); }}>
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
          {usable.length > 0 && !rows.some((r) => r.from) && <Button type="button" variant="outline" className={`${CLINICAL_CONTROL} justify-self-start`} onClick={copy}>Isi dari Sesi Lalu</Button>}
        </section>
      )}
      {device && rows.map((r, i) => {
        const rested = calm.find((x) => x.id === r.id);
        const now = askOf(r);
        const ask = rested && sameAsk(now, askOf(rested)) ? now : null;
        const ref = ask && strength.find((x) => x.id === ask.line);
        return (
        <fieldset key={r.id} className="m-0 grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border p-4">
          <legend className="sr-only">{`Area ${i + 1}`}</legend>
          <div className="flex min-w-0 items-end gap-2">
            <Field label={rows.length > 1 ? `Area ${i + 1}` : "Area"} className="flex-1">{(c) => <input {...c} required minLength={2} maxLength={120} value={r.area} onChange={(e) => set(r.id, { area: e.target.value })} placeholder="Contoh: Pipi kanan" className={FIELD_INPUT_CLINICAL} />}</Field>
            {rows.length > 1 && <Button type="button" variant="ghost" className={CLINICAL_CONTROL} aria-label={`Hapus area ${r.area || i + 1}`} onClick={() => setRows(rows.filter((x) => x.id !== r.id))}>Hapus</Button>}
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
          {ask && ref && power && (
            <Notice tone="safety">
              <div className="grid min-w-0 gap-2 text-foreground">
                <p id={`${id}-${r.id}`} role="alert" className="m-0">{`${power.label} sesi lalu ${typedValue(ask.was)} ${unitText(power.unit)} (${date(ref.at)}), sekarang ${typedValue(ask.now)} ${unitText(power.unit)}. Cek lagi layar alat.`}</p>
                <label className="flex min-h-[var(--target-clinical)] min-w-0 cursor-pointer items-center gap-3 font-medium">
                  <input key={`${ask.line} ${ask.was} ${compared(r)}`} type="checkbox" required aria-describedby={`${id}-${r.id}`} defaultChecked={sameAsk(r.checked, ask)} onChange={(e) => set(r.id, { checked: e.target.checked ? ask : undefined })} className="size-5 shrink-0 accent-primary" />
                  <span className="min-w-0">Angka ini benar</span>
                </label>
              </div>
            </Notice>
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
        );
      })}
      {device && !fix && rows.length < 12 && <Button type="button" variant="outline" className={`${CLINICAL_CONTROL} justify-self-start`} onClick={add}>Tambah Area</Button>}
    </div>
  );
}
