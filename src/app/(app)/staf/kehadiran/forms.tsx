"use client";
// The sheets of Kehadiran: correct one row (its history stands above the fields), write down somebody without a row, pair and revoke the code screen.
// What was typed survives a refusal (keluhan/typed.ts). Hours are those of the branch's own clock.
import { ExternalLink, MonitorSmartphone, PencilLine, UserPlus } from "lucide-react";
import { useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { CopyText } from "../../../../components/ui/copy-text";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormTimePicker } from "../../../../components/ui/form-time";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { useSaid, useTyped } from "../../keluhan/typed";
import { ConfirmSubmit } from "../../kasir/confirm";
import { type AttendanceState, correctAction, pairAction, revokeAction } from "./actions";

export type Zone = { tz: string; label: string }; // "Asia/Makassar", "WITA"
/** One stay as the form shows it: "09.02–17.00" for the choice, "HH:MM" for the pickers, and its history in words, oldest first. */
export type StayForm = { id: string; label: string; came: string; left: string; absent: boolean; lines: string[] };
export type RowForm = { staffId: string; name: string; date: string; day: string; hours: string | null; stays: StayForm[] };
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

type Typed = (name: string, first?: string) => string;
function Hours({ s, typed, zone, came, left }: { s: AttendanceState; typed: Typed; zone: Zone; came: string; left: string }) {
  const at = { timeZone: zone.tz, tzLabel: zone.label };
  return (
    <div className={grid2}>
      <Field label={`Jam datang (${zone.label})`} error={s.fields?.came}>{(c) => <FormTimePicker {...c} {...at} name="came" required defaultValue={typed("came", came)} />}</Field>
      <Field label={`Jam pulang (${zone.label})`} optional help="Kosongkan bila orangnya masih di klinik." error={s.fields?.left}>{(c) => <FormTimePicker {...c} {...at} name="left" defaultValue={typed("left", left)} />}</Field>
    </div>
  );
}
const Reason = ({ s, typed, example }: { s: AttendanceState; typed: Typed; example: string }) => (
  <Field label="Alasan" help="Terbaca oleh orangnya dan tersimpan di riwayat." error={s.fields?.reason}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder={example} className={FIELD_INPUT} />}</Field>
);

/** Koreksi: a new line in the history of the stay, never a changed one. Somebody without any stay gets the first one. */
export function CorrectionSheet({ ctx, branch, zone, row }: { ctx: RenderedContext; branch: string; zone: Zone; row: RowForm }) {
  const { s, act, typed } = useTyped<AttendanceState>(useSaid(correctAction));
  const last = row.stays.at(-1);
  const [id, setId] = useState(last?.id ?? "");
  const stay = row.stays.find((x) => x.id === id) ?? last;
  const [absent, setAbsent] = useState(false);
  return (
    <FormSheet label="Koreksi Kehadiran" button="Koreksi" buttonLabel={`Koreksi kehadiran ${row.name}, ${row.day}`} icon={<PencilLine aria-hidden="true" />} answer={s}
      note={[row.name, row.day, row.hours && `jadwal ${row.hours} ${zone.label}`].filter(Boolean).join(" · ")}>{(key, fresh) => (
      <form action={act} onReset={(e) => e.preventDefault()} aria-label={`Koreksi kehadiran ${row.name}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <input type="hidden" name="branch" value={branch} /><input type="hidden" name="staff" value={row.staffId} /><input type="hidden" name="date" value={row.date} />
        {row.stays.length > 1 ? (
          <Field label="Catatan yang dikoreksi">{(c) => (
            <FormSelect {...c} name="attendance" value={stay?.id} onValueChange={(v) => { setId(v); setAbsent(false); }}>{row.stays.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</FormSelect>
          )}</Field>
        ) : <input type="hidden" name="attendance" value={stay?.id ?? ""} />}
        {stay && stay.lines.length > 0 && (
          <section aria-label="Riwayat catatan" className="grid min-w-0 gap-1 rounded-md bg-muted/60 px-3 py-2">
            <p className="m-0 text-xs font-medium text-foreground">Riwayat</p>
            <ol className="m-0 grid min-w-0 list-none gap-0.5 p-0">{stay.lines.map((x, i) => <li key={i} className={muted}>{x}</li>)}</ol>
          </section>
        )}
        <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" name="absent" value="1" checked={absent} onChange={(e) => setAbsent(e.currentTarget.checked)} />Tidak datang</label>
        {!absent && <Hours key={stay?.id ?? ""} s={s} typed={typed} zone={zone} came={stay?.came ?? ""} left={stay?.left ?? ""} />}
        <Reason s={s} typed={typed} example="Contoh: lupa menekan Pulang" />
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Koreksi" />
      </form>
    )}</FormSheet>
  );
}

/** Catat Kehadiran: somebody who worked outside the roster, or could not press the button. */
export function RecordSheet({ ctx, branch, branchName, zone, people, day, today, first }: { ctx: RenderedContext; branch: string; branchName: string; zone: Zone; people: { id: string; name: string }[]; day: string; today: string; first: string }) {
  const { s, act, typed } = useTyped<AttendanceState>(useSaid(correctAction));
  return (
    <FormSheet label="Catat Kehadiran" icon={<UserPlus aria-hidden="true" />} prominent answer={s} note={`${branchName}. Untuk yang bekerja di luar jadwal atau tidak bisa mencatat sendiri.`}>{(key, fresh) => (
      <form action={act} aria-label="Catat kehadiran" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <input type="hidden" name="branch" value={branch} />
        <div className={grid2}>
          <Field label="Staf" error={s.fields?.staff}>{(c) => (
            <FormCombobox {...c} name="staff" required defaultValue={typed("staff")} searchPlaceholder="Cari nama staf…">
              <option value="">Pilih staf</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Tanggal" error={s.fields?.date}>{(c) => <FormDatePicker {...c} name="date" required min={first} max={today} defaultValue={typed("date", day > today ? today : day)} />}</Field>
        </div>
        <Hours s={s} typed={typed} zone={zone} came="" left="" />
        <Reason s={s} typed={typed} example="Contoh: menggantikan Rina" />
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}

/** Pasangkan Layar: the tautan is in this answer only, to open on the tablet, the TV or the front office computer. */
export function PairScreen({ ctx, branch, prominent = false }: { ctx: RenderedContext; branch: string; prominent?: boolean }) {
  const { s, act, typed, pending } = useTyped<AttendanceState>(pairAction);
  return (
    <div className="grid min-w-0 gap-3">
      <form action={act} aria-label="Pasangkan layar kode" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
        <input type="hidden" name="branch" value={branch} />
        <Field label="Nama layar" error={s.fields?.label}>{(c) => <input {...c} name="label" required minLength={2} maxLength={60} defaultValue={typed("label")} placeholder="Contoh: Tablet front office" className={`${FIELD_INPUT} max-w-sm`} />}</Field>
        <Button type="submit" variant={prominent ? "default" : "outline"} aria-disabled={pending} className="justify-self-start"><MonitorSmartphone aria-hidden="true" />Pasangkan Layar</Button>
        <FormNotice answer={s} />
      </form>
      {s.link && (
        <div className="grid min-w-0 gap-2 rounded-md bg-muted/60 p-3">
          <p className="m-0 font-mono text-xs break-all">{s.link}</p>
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <CopyText text={s.link} name="tautan layar" label="Salin Tautan" size="sm" />
            <Button asChild variant="outline" size="sm"><a href={s.link} target="_blank" rel="noreferrer" className="no-underline"><ExternalLink aria-hidden="true" />Buka di Sini</a></Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function RevokeScreen({ ctx, screen, label, only }: { ctx: RenderedContext; screen: string; label: string; only: boolean }) {
  const { s, act, pending } = useTyped<AttendanceState>(useSaid(revokeAction));
  return (
    <form action={act} aria-label={`Cabut ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="screen" value={screen} />
      <ConfirmSubmit label="Cabut" ariaLabel={`Cabut ${label}`} variant="outline" pending={pending} ask={`Cabut ${label}? Kodenya langsung tidak berlaku.${only ? " Setelah ini staf cabang ini tidak bisa mencatat Datang dan Pulang sampai ada layar lagi." : ""}`} />
      <FormNotice answer={s} />
    </form>
  );
}
