"use client";
// Logbook forms (UX-9 ▸ Logbook; T-068), each in the shared sheet. Every write form posts its rendered context (HYG-009 B2-1), the branch it
// was rendered for and an idempotency key that a new answer (n) replaces; what was typed survives a refusal (keluhan/typed.ts). `fix`:
// the same form opened as "Koreksi" for one entry, prefilled, posting `corrects` (a new entry; the old one stays, D-24).
import { Plus } from "lucide-react";
import { useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Entry, StoredWaste } from "../../../modules/safety/safety";
import { useTyped } from "../keluhan/typed";
import { entryAction, type LogFormState, scheduleAction } from "./actions";
import { HandedOver } from "./handed-over";
import { date, METHOD, RESULT } from "./labels";

const input = FIELD_INPUT;
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2";
export type Opt = { id: string; name: string };
export type Common = { ctx: RenderedContext; branch: string; today: string };
const Hidden = ({ ctx, branch, fix }: { ctx: RenderedContext; branch: string; fix?: Entry }) => (
  <><ContextFields ctx={ctx} /><input type="hidden" name="branch" value={branch} />{fix && <input type="hidden" name="corrects" value={fix.id} />}</>
);
const FIX_HINT = "Koreksi disimpan sebagai catatan baru. Catatan lama tetap tersimpan dan ditandai Dikoreksi.";
const NEW_HINT = "Catatan yang tersimpan tidak dapat dihapus. Bila salah, buat koreksinya.";

// One entry form: the page's main action, or Koreksi of one row (its accessible name says which). `second`: a second action beside the main
// one. `noteLabel`: the note is asked for (the decision on the kit). `sent`: the refused submission, for the ticks `typed` cannot give back.
export function EntrySheet({ label, name, fix, fixName, ctx, branch, example, second, noteLabel, children }: {
  label: string; name: string; fix?: Entry; fixName: string; ctx: RenderedContext; branch: string; example: string; second?: boolean; noteLabel?: string;
  children: (typed: (name: string, first?: string) => string, sent?: FormData) => React.ReactNode;
}) {
  const { s, act, typed, sent } = useTyped<LogFormState>(entryAction);
  return (
    <FormSheet label={fix ? "Koreksi" : label} note={fix ? FIX_HINT : NEW_HINT} buttonLabel={fix ? `Koreksi ${fixName}, ${date(fix.performed_on)}` : undefined} icon={!fix && <Plus aria-hidden="true" />} prominent={!fix && !second} over={!!fix?.corrected} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={fix ? `Koreksi ${fixName}` : name} className="grid min-w-0 gap-4">
        <Hidden ctx={ctx} branch={branch} fix={fix} />{key}
        {children(typed, sent)}
        <Field label={noteLabel ?? (fix ? "Alasan koreksi" : "Catatan (opsional)")}>{(c) => <input {...c} name="note" required={!!fix || !!noteLabel} minLength={3} maxLength={500} defaultValue={typed("note")} placeholder={fix ? `Contoh: ${example}` : "Tambahkan catatan (opsional)"} className={input} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save={fix ? "Simpan Koreksi" : "Simpan"} />
      </form>
    )}</FormSheet>
  );
}

// `last`: the newest entry of this branch. Most cycles repeat the one before, so one press fills method, sterilizer, room and set from it; date, cycle number and result
// stay as they are, because those say what happened this time. A device or room out of use by now is not taken over.
export const repeatOf = (last: Entry | undefined, devices: Opt[], rooms: Opt[]) => last && {
  method: last.method ?? "", device: devices.find((d) => d.id === last.device_id)?.id ?? "", room: rooms.find((r) => r.name === last.room_name)?.id ?? "", items: last.items ?? "",
};
export function SterilizationForm({ today, devices, rooms, fix, last, ...p }: Common & { devices: Opt[]; rooms: Opt[]; fix?: Entry; last?: Entry }) {
  const [like, setLike] = useState(0); // each press draws the four fields again

  // A correction starts from what the entry says: its device stays a choice when it is out of use by now, or it would be dropped unseen.
  // The entry carries the name of its room only, so a room out of use cannot be sent again: the field says so.
  const own = fix?.device_id && !devices.some((d) => d.id === fix.device_id) ? [{ id: fix.device_id, name: `${fix.device_label ?? "Alat"} (nonaktif)` }] : [];
  const choices = [...devices, ...own];
  const room = rooms.find((r) => r.name === fix?.room_name);
  const roomHelp = fix?.room_name && !room ? `${fix.room_name} tidak aktif lagi. Koreksi disimpan tanpa ruang itu.` : undefined;
  return (
    <EntrySheet {...p} label="Catat Sterilisasi" name="Catat sterilisasi" fix={fix} fixName="catatan sterilisasi" example="Nomor siklus salah ketik">{(typed, sent) => {
      const same = like > 0 && !sent ? repeatOf(last, devices, rooms) : undefined; // after a refusal what was typed counts
      const of = (name: "method" | "device" | "room" | "items", own?: string) => (same ? same[name] : typed(name, own));
      return (
      <>
        <input type="hidden" name="kind" value="sterilization" />
        {last && !fix && <Button type="button" variant="outline" className="justify-self-start" onClick={() => setLike((x) => x + 1)}>Seperti Catatan Terakhir</Button>}
        <div className={grid2}>
          <Field label="Tanggal">{(c) => <FormDatePicker {...c} name="performed_on" defaultValue={typed("performed_on", fix?.performed_on.slice(0, 10) ?? today)} max={today} required />}</Field>
          <Field label="Nomor siklus (opsional)">{(c) => <FormInput {...c} lock="uppercaseCode" name="cycle_no" maxLength={40} defaultValue={typed("cycle_no", fix?.cycle_no)} placeholder="Contoh: S-01" />}</Field>
          <Field label="Metode">{(c) => (
            <FormSelect {...c} key={`m${like}`} name="method" required defaultValue={of("method", fix?.method)}>
              <option value="" disabled>Pilih metode</option>
              {Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Hasil indikator">{(c) => (
            <FormSelect {...c} name="passed" required defaultValue={typed("passed", fix?.passed === undefined ? "" : fix.passed ? "yes" : "no")}>
              <option value="" disabled>Pilih hasil</option>
              <option value="yes">Lulus</option>
              <option value="no">Gagal</option>
            </FormSelect>
          )}</Field>
          {choices.length > 0 && (
            <Field label="Alat sterilisator (opsional)">{(c) => (
              <FormCombobox {...c} key={`d${like}`} name="device" defaultValue={of("device", fix?.device_id)} searchPlaceholder="Cari alat…">
                <option value="">Tanpa alat</option>
                {choices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </FormCombobox>
            )}</Field>
          )}
          {(rooms.length > 0 || roomHelp) && (
            <Field label="Ruang (opsional)" help={roomHelp}>{(c) => (
              <FormSelect {...c} key={`r${like}`} name="room" defaultValue={of("room", room?.id)}>
                <option value="">Tanpa ruang</option>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </FormSelect>
            )}</Field>
          )}
        </div>
        <Field label="Alat atau set yang disterilkan">{(c) => <input {...c} key={`i${like}`} name="items" required minLength={2} maxLength={500} defaultValue={of("items", fix?.items)} placeholder="Contoh: Set ekstraksi komedo, pinset steril" className={input} />}</Field>
      </>
      );
    }}</EntrySheet>
  );
}

export function DeviceEntryForm({ today, devices, fix, ...p }: Common & { devices: Opt[]; fix?: Entry }) {
  const id = useId();
  return (
    <EntrySheet {...p} label="Catat Kalibrasi atau Perawatan" name="Catat kalibrasi atau perawatan" fix={fix} fixName={`catatan ${fix?.device_label ?? "alat"}`} example="Hasil salah dipilih">{(typed) => (
      <div className={grid2}>
        {/* A correction keeps the kind and the device of the entry it corrects (the database requires the same kind). */}
        {fix ? <><input type="hidden" name="kind" value={fix.kind} /><input type="hidden" name="device" value={fix.device_id ?? ""} /></> : (
          <>
            <div className="grid min-w-0 content-start gap-1">
              <span id={`${id}-k`} className={FIELD_LABEL}>Jenis</span>
              <FormSegmented name="kind" required defaultValue={typed("kind", "calibration")} aria-labelledby={`${id}-k`}
                options={[{ value: "calibration", label: "Kalibrasi" }, { value: "maintenance", label: "Perawatan" }]} />
            </div>
            <Field label="Alat">{(c) => (
              <FormCombobox {...c} name="device" required defaultValue={typed("device")} searchPlaceholder="Cari alat…">
                <option value="" disabled>Pilih alat</option>
                {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </FormCombobox>
            )}</Field>
          </>
        )}
        <Field label="Tanggal">{(c) => <FormDatePicker {...c} name="performed_on" defaultValue={typed("performed_on", fix?.performed_on.slice(0, 10) ?? today)} max={today} required />}</Field>
        <Field label="Hasil">{(c) => (
          <FormSelect {...c} name="result" required defaultValue={typed("result", fix?.result)}>
            <option value="" disabled>Pilih hasil</option>
            {Object.entries(RESULT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Teknisi atau perusahaan servis">{(c) => <input {...c} name="performer_name" required minLength={2} maxLength={120} defaultValue={typed("performer_name", fix?.performer_name)} placeholder="Tulis nama teknisi atau perusahaan servis" className={input} />}</Field>
        <Field label="Nomor sertifikat (opsional)">{(c) => <input {...c} name="certificate_no" maxLength={80} defaultValue={typed("certificate_no", fix?.certificate_no)} placeholder="Contoh: KAL-2026-001" className={input} />}</Field>
      </div>
    )}</EntrySheet>
  );
}

export function WasteForm({ today, fix, stored = [], ...p }: Common & { fix?: Entry; stored?: StoredWaste[] }) {
  return (
    <EntrySheet {...p} label="Catat Serah Limbah B3" name="Catat serah limbah B3" fix={fix} fixName="catatan serah limbah B3" example="Berat salah ketik">{(typed, sent) => (
      <>
        <input type="hidden" name="kind" value="b3_waste" />
        <div className={grid2}>
          <Field label="Tanggal serah">{(c) => <FormDatePicker {...c} name="performed_on" defaultValue={typed("performed_on", fix?.performed_on.slice(0, 10) ?? today)} max={today} required />}</Field>
          <HandedOver category={typed("waste_category", fix?.waste_category)} stored={[...(fix?.closes ?? []), ...stored]} ticked={sent ? sent.getAll("closes").map(String) : fix?.closes?.map((x) => x.id)} />
          <Field label="Jumlah (gram)">{(c) => <FormInput {...c} lock="digits" name="quantity_grams" required defaultValue={typed("quantity_grams", fix?.quantity_grams?.toString())} placeholder="Contoh: 1500" />}</Field>
          <Field label="Pengangkut berizin">{(c) => <input {...c} name="handler_name" required minLength={2} maxLength={120} defaultValue={typed("handler_name", fix?.handler_name)} placeholder="Contoh: PT Pengelola Limbah Medis" className={input} />}</Field>
          <Field label="Nomor bukti serah (manifes)">{(c) => <input {...c} name="handover_ref" required maxLength={80} defaultValue={typed("handover_ref", fix?.handover_ref)} placeholder="Contoh: MNF-2026-001" className={input} />}</Field>
        </div>
      </>
    )}</EntrySheet>
  );
}

export function ScheduleForm({ ctx, branch, device, label, kind, s0, today }: Common & {
  device: string; label: string; kind: "calibration" | "maintenance"; s0?: { interval_days: number; next_due_on: string; active: boolean };
}) {
  const { s, act, typed, sent } = useTyped<LogFormState>(scheduleAction);
  const what = kind === "calibration" ? "Kalibrasi" : "Perawatan";
  return (
    <FormSheet label={`Jadwal ${what}`} note={label} buttonLabel={`Jadwal ${what} ${label}`} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={`Jadwal ${what.toLowerCase()} ${label}`} className="grid min-w-0 gap-4">
        <Hidden ctx={ctx} branch={branch} />{key}
        <input type="hidden" name="device" value={device} /><input type="hidden" name="kind" value={kind} /><input type="hidden" name="existing" value={s0 ? "1" : "0"} />
        <div className={grid2}>
          <Field label="Interval (hari)">{(c) => <FormInput {...c} lock="digits" name="interval_days" required defaultValue={typed("interval_days", String(s0?.interval_days ?? (kind === "calibration" ? 180 : 30)))} placeholder={kind === "calibration" ? "180" : "30"} />}</Field>
          <Field label="Jatuh tempo berikutnya">{(c) => <FormDatePicker {...c} name="next_due_on" required defaultValue={typed("next_due_on", s0?.next_due_on ?? today)} />}</Field>
        </div>
        {s0 && (
          <label className="flex min-h-[var(--target)] items-center gap-3 text-sm">
            <input type="checkbox" name="active" value="on" defaultChecked={sent ? sent.get("active") === "on" : s0.active} className="size-5 accent-primary" />
            <span>Jadwal aktif</span>
          </label>
        )}
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Jadwal" />
      </form>
    )}</FormSheet>
  );
}
