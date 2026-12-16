"use client";
// Logbook forms (UX-9 ▸ Logbook; T-068). Every write form posts its rendered context (HYG-009 B2-1), the branch it was
// rendered for and a fresh idempotency key (remounted after every answer: n). Sheets open in place. `fix`: the same
// form opened as "Koreksi" for one entry, prefilled, posting `corrects` (a new entry; the old one stays, D-24).
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Entry } from "../../../modules/safety/safety";
import { entryAction, type LogFormState, scheduleAction } from "./actions";
import { METHOD, RESULT, WASTE } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground";
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
function Sheet({ label, prominent, children }: { label: string; prominent?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!open) return <Button type="button" variant={prominent ? "default" : "secondary"} onClick={() => setOpen(true)} className="justify-self-start">{label}</Button>;
  return (
    <section aria-label={label} className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h2 className="m-0 text-base font-semibold text-foreground">{label}</h2>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Tutup</Button>
      </div>
      {children}
    </section>
  );
}
type Opt = { id: string; name: string };
const Hidden = ({ ctx, branch, fix }: { ctx: RenderedContext; branch: string; fix?: Entry }) => (
  <><ContextFields ctx={ctx} /><Key /><input type="hidden" name="branch" value={branch} />{fix && <input type="hidden" name="corrects" value={fix.id} />}</>
);
const FIX_HINT = "Koreksi disimpan sebagai catatan baru; catatan lama tetap tersimpan dan ditandai Dikoreksi.";

export function SterilizationForm({ ctx, branch, today, devices, rooms, fix }: { ctx: RenderedContext; branch: string; today: string; devices: Opt[]; rooms: Opt[]; fix?: Entry }) {
  const [s, act, pending] = useActionState<LogFormState, FormData>(entryAction, {});
  return (
    <Sheet label={fix ? "Koreksi" : "Catat Sterilisasi"} prominent={!fix}>
      <form action={act} key={`st${s.n ?? 0}`} aria-label={fix ? "Koreksi catatan sterilisasi" : "Catat sterilisasi"} className="grid min-w-0 gap-3">
        <Hidden ctx={ctx} branch={branch} fix={fix} /><input type="hidden" name="kind" value="sterilization" />
        {fix && <p className={hint}>{FIX_HINT}</p>}
        <div className={grid2}>
          <Field label="Tanggal">{(c) => <FormDatePicker {...c} name="performed_on" defaultValue={fix?.performed_on.slice(0, 10) ?? today} max={today} required  />}</Field>
          <Field label="Nomor siklus (opsional)">{(fc) => <FormInput {...fc} lock="uppercaseCode" name="cycle_no" maxLength={40} defaultValue={fix?.cycle_no ?? ""} placeholder="Contoh: S-01" />}</Field>
          <Field label="Metode">{(c) => (
            <FormSelect {...c} name="method" required defaultValue={fix?.method ?? ""}>
              <option value="" disabled>Pilih metode</option>
              {Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Hasil indikator">{(c) => (
            <FormSelect {...c} name="passed" required defaultValue={fix?.passed === undefined ? "" : fix.passed ? "yes" : "no"}>
              <option value="" disabled>Pilih hasil</option>
              <option value="yes">Lulus</option>
              <option value="no">Gagal</option>
            </FormSelect>
          )}</Field>
          {devices.length > 0 && (
            <Field label="Alat sterilisator (opsional)">{(c) => (
              <FormCombobox {...c} name="device" defaultValue={fix?.device_id ?? ""} searchPlaceholder="Cari alat…">
                <option value="">Tanpa alat</option>
                {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </FormCombobox>
            )}</Field>
          )}
          {rooms.length > 0 && (
            <Field label="Ruang (opsional)">{(c) => (
              <FormSelect {...c} name="room" defaultValue={rooms.find((r) => r.name === fix?.room_name)?.id ?? ""}>
                <option value="">Tanpa ruang</option>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </FormSelect>
            )}</Field>
          )}
        </div>
        <Field label="Alat atau set yang disterilkan">{(c) => <input {...c} name="items" required minLength={2} maxLength={500} defaultValue={fix?.items ?? ""} placeholder="Contoh: Set ekstraksi komedo, pinset steril" className={input} />}</Field>
        <Field label={fix ? "Alasan koreksi" : "Catatan (opsional)"}>{(c) => <input {...c} name="note" required={!!fix} minLength={fix ? 3 : undefined} maxLength={500} placeholder={fix ? "Contoh: Nomor siklus salah ketik" : "Tambahkan catatan (opsional)"} className={input} />}</Field>
        <FormNotice answer={s} />
        <Button type="submit" disabled={pending} className="justify-self-start">{fix ? "Simpan Koreksi" : "Simpan"}</Button>
      </form>
    </Sheet>
  );
}

export function DeviceEntryForm({ ctx, branch, today, devices, device, fix }: { ctx: RenderedContext; branch: string; today: string; devices: Opt[]; device?: string; fix?: Entry }) {
  const [s, act, pending] = useActionState<LogFormState, FormData>(entryAction, {});
  const id = useId();
  const one = devices.find((d) => d.id === device);
  return (
    <Sheet label={fix ? "Koreksi" : one ? `Catat untuk ${one.name}` : "Catat Kalibrasi atau Perawatan"} prominent={!one && !fix}>
      <form action={act} key={`dv${s.n ?? 0}`} aria-label={fix ? `Koreksi catatan ${fix.device_label ?? "alat"}` : one ? `Catat kalibrasi atau perawatan ${one.name}` : "Catat kalibrasi atau perawatan"} className="grid min-w-0 gap-3">
        <Hidden ctx={ctx} branch={branch} fix={fix} />
        {fix && <p className={hint}>{FIX_HINT}</p>}
        <div className={grid2}>
          {/* A correction keeps the kind and the device of the entry it corrects (the database requires the same kind). */}
          {fix ? <><input type="hidden" name="kind" value={fix.kind} /><input type="hidden" name="device" value={fix.device_id ?? ""} /></> : <div className="grid min-w-0 content-start gap-1">
            <span id={`${id}-k`}>Jenis</span>
            <FormSegmented
              name="kind"
              required
              defaultValue="calibration"
              aria-labelledby={`${id}-k`}
              options={[
                { value: "calibration", label: "Kalibrasi" },
                { value: "maintenance", label: "Perawatan" },
              ]}
            />
          </div>}
          <Field label="Tanggal">{(c) => <FormDatePicker {...c} name="performed_on" defaultValue={fix?.performed_on.slice(0, 10) ?? today} max={today} required  />}</Field>
          {fix ? null : one ? <input type="hidden" name="device" value={one.id} /> : (
            <Field label="Alat">{(c) => (
              <FormCombobox {...c} name="device" required defaultValue="" searchPlaceholder="Cari alat…">
                <option value="" disabled>Pilih alat</option>
                {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </FormCombobox>
            )}</Field>
          )}
          <Field label="Hasil">{(c) => (
            <FormSelect {...c} name="result" required defaultValue={fix?.result ?? ""}>
              <option value="" disabled>Pilih hasil</option>
              {Object.entries(RESULT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Teknisi atau vendor">{(c) => <input {...c} name="performer_name" required minLength={2} maxLength={120} defaultValue={fix?.performer_name ?? ""} placeholder="Masukkan nama teknisi atau vendor" className={input} />}</Field>
          <Field label="Nomor sertifikat (opsional)">{(fc) => <input {...fc} name="certificate_no" maxLength={80} defaultValue={fix?.certificate_no ?? ""} placeholder="Contoh: KAL-2026-001" className={input} />}</Field>
        </div>
        <Field label={fix ? "Alasan koreksi" : "Catatan (opsional)"}>{(c) => <input {...c} name="note" required={!!fix} minLength={fix ? 3 : undefined} maxLength={500} placeholder={fix ? "Contoh: Hasil salah dipilih" : "Tambahkan catatan (opsional)"} className={input} />}</Field>
        <FormNotice answer={s} />
        <Button type="submit" disabled={pending} className="justify-self-start">{fix ? "Simpan Koreksi" : "Simpan"}</Button>
      </form>
    </Sheet>
  );
}

export function WasteForm({ ctx, branch, today, fix }: { ctx: RenderedContext; branch: string; today: string; fix?: Entry }) {
  const [s, act, pending] = useActionState<LogFormState, FormData>(entryAction, {});
  return (
    <Sheet label={fix ? "Koreksi" : "Catat Serah Limbah B3"} prominent={!fix}>
      <form action={act} key={`w${s.n ?? 0}`} aria-label={fix ? "Koreksi catatan serah limbah B3" : "Catat serah limbah B3"} className="grid min-w-0 gap-3">
        <Hidden ctx={ctx} branch={branch} fix={fix} /><input type="hidden" name="kind" value="b3_waste" />
        {fix && <p className={hint}>{FIX_HINT}</p>}
        <div className={grid2}>
          <Field label="Tanggal serah">{(c) => <FormDatePicker {...c} name="performed_on" defaultValue={fix?.performed_on.slice(0, 10) ?? today} max={today} required  />}</Field>
          <Field label="Kategori">{(fc) => (
            <FormSelect {...fc} name="waste_category" required defaultValue={fix?.waste_category ?? ""}>
              <option value="" disabled>Pilih kategori</option>
              {Object.entries(WASTE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Jumlah (gram)">{(c) => <FormInput {...c} lock="digits" name="quantity_grams" required defaultValue={fix?.quantity_grams ?? undefined} placeholder="Contoh: 1500" />}</Field>
          <Field label="Pengangkut berizin">{(c) => <input {...c} name="handler_name" required minLength={2} maxLength={120} defaultValue={fix?.handler_name ?? ""} placeholder="Contoh: PT Pengelola Limbah Medis" className={input} />}</Field>
          <Field label="Nomor bukti serah (manifes)">{(c) => <input {...c} name="handover_ref" required maxLength={80} defaultValue={fix?.handover_ref ?? ""} placeholder="Contoh: MNF-2026-001" className={input} />}</Field>
        </div>
        <Field label={fix ? "Alasan koreksi" : "Catatan (opsional)"}>{(c) => <input {...c} name="note" required={!!fix} minLength={fix ? 3 : undefined} maxLength={500} placeholder={fix ? "Contoh: Berat salah ketik" : "Tambahkan catatan (opsional)"} className={input} />}</Field>
        <FormNotice answer={s} />
        <Button type="submit" disabled={pending} className="justify-self-start">{fix ? "Simpan Koreksi" : "Simpan"}</Button>
      </form>
    </Sheet>
  );
}

export function ScheduleForm({ ctx, branch, device, label, kind, s0, today }: {
  ctx: RenderedContext; branch: string; device: string; label: string; kind: "calibration" | "maintenance"; today: string;
  s0?: { interval_days: number; next_due_on: string; active: boolean };
}) {
  const [s, act, pending] = useActionState<LogFormState, FormData>(scheduleAction, {});
  const what = kind === "calibration" ? "Kalibrasi" : "Perawatan";
  return (
    <Sheet label={`Jadwal ${what}`}>
      <form action={act} key={`sc${s.n ?? 0}`} aria-label={`Jadwal ${what.toLowerCase()} ${label}`} className="grid min-w-0 gap-3">
        <Hidden ctx={ctx} branch={branch} /><input type="hidden" name="device" value={device} /><input type="hidden" name="kind" value={kind} /><input type="hidden" name="existing" value={s0 ? "1" : "0"} />
        <div className={grid2}>
          <Field label="Interval (hari)">{(c) => <FormInput {...c} lock="digits" name="interval_days" required defaultValue={s0?.interval_days ?? (kind === "calibration" ? 180 : 30)} placeholder={kind === "calibration" ? "180" : "30"} />}</Field>
          <Field label="Jatuh tempo berikutnya">{(c) => <FormDatePicker {...c} name="next_due_on" required defaultValue={s0?.next_due_on ?? today}  />}</Field>
        </div>
        {s0 && (
          <label className="flex min-h-[var(--target)] items-center gap-3">
            <input type="checkbox" name="active" value="on" defaultChecked={s0.active} className="size-5" />
            <span>Jadwal aktif</span>
          </label>
        )}
        <FormNotice answer={s} />
        <Button type="submit" disabled={pending} className="justify-self-start">Simpan Jadwal</Button>
      </form>
    </Sheet>
  );
}
