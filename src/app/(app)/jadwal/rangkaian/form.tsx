"use client";
// Jadwalkan Rangkaian (FF-8): from what is paid or planned to appointments for all sessions, with one press. Asked: how many, how far apart, from when,
// and what the patient wishes (day, hour, person). The form proposes; every row can be changed.
import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormFoot, FormSection } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormInput } from "../../../../components/ui/form-input";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { Source } from "../../../../modules/scheduling/course/course";
import { MOST_SESSIONS } from "../../../../modules/scheduling/course/pick";
import { courseBookAction } from "../actions";
import { LastWith } from "../bersama/last-with";
import { type Patient, patientLine } from "../forms";
import { useSend } from "../janji-forms";
import { CHANNEL, dateText } from "../labels";
import { CourseRows } from "./rows";
import { DEFAULT_GAP, HOURS, WEEKDAYS } from "./words";

const idOf = (x: Source) => `${x.kind}|${x.id}|${x.itemId}`;
const titleOf = (x: Source) => (x.kind === "package" ? `${x.service}, paket ${x.title}` : `${x.service}, rencana tahap ${x.stage}`);

export function CourseForm({ ctx, branch, tz, today, patient, sources, preset, performers, back }: {
  ctx: RenderedContext; branch: string; tz: string; today: string; patient: Patient; sources: Source[]; preset?: string; performers: { id: string; name: string }[]; back: string;
}) {
  const [chosen, setChosen] = useState(preset ?? idOf(sources[0]));
  const src = sources.find((x) => idOf(x) === chosen) ?? sources[0];
  const most = Math.min(src.open, MOST_SESSIONS);
  const [n, setN] = useState(0); // 0: all that is open
  const [gap, setGap] = useState("");
  const [first, setFirst] = useState("");
  const [weekday, setWeekday] = useState("");
  const [hour, setHour] = useState("");
  const [staff, setStaff] = useState("");
  const [count, setCount] = useState({ found: 0, all: 0 });
  const onCount = useCallback((found: number, all: number) => setCount((c) => (c.found === found && c.all === all ? c : { found, all })), []);
  const { s, pending, n: answers, act, onSubmit } = useSend(courseBookAction);
  const form = useId();
  const days = /^\d{1,3}$/.test(gap) && Number(gap) >= 1 ? Number(gap) : src.planDays ?? src.minDays ?? DEFAULT_GAP;
  const many = n && n <= most ? n : most;
  const pick = (v: string) => { setChosen(v); setN(0); setGap(""); setFirst(""); };
  const facts = [`${src.left} sesi ${src.kind === "package" ? "belum dipakai" : "belum dikerjakan"}`, src.booked > 0 && `${src.booked} sudah punya janji`, src.lastDay && `paket berlaku sampai ${dateText(src.lastDay)}`].filter(Boolean).join(", ");
  return (
    <FormColumns side={
      <form id={form} action={act} onSubmit={onSubmit} aria-label="Simpan rangkaian" className="grid min-w-0">
        <FormSection title="Simpan" stacked foot={
          <FormFoot>
            <Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button>
            <Button type="submit" aria-disabled={pending || count.found === 0}>{pending ? "Menyimpan…" : count.found ? `Simpan ${count.found} Janji` : "Simpan Janji"}</Button>
          </FormFoot>
        }>
          <ContextFields ctx={ctx} /><Key key={answers} />
          <input type="hidden" name="branch" value={branch} /><input type="hidden" name="patient" value={patient.id} /><input type="hidden" name="source" value={idOf(src)} />
          <Field label="Janji dibuat lewat" error={s.fields?.channel}>
            {(c) => (
              <FormSelect {...c} name="channel" defaultValue="">
                <option value="" disabled>Pilih salah satu</option>
                {Object.entries(CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
          <p className="m-0 text-sm text-muted-foreground" role="status">{count.all > 0 && count.found < count.all ? `${count.found} dari ${count.all} sesi dapat jam. Sisanya bisa dijadwalkan nanti dari halaman ini.` : "Semua janji disimpan sekaligus. Bila satu jam baru saja terisi, tidak ada yang tersimpan."}</p>
          <FormNotice answer={s} />
        </FormSection>
      </form>
    }>
      <FormSection title="Pasien" stacked><PersonCell name={patient.fullName} detail={patientLine(patient)} /></FormSection>
      <FormSection title="Yang dijadwalkan">
        {sources.length > 1 ? <Field label="Paket atau rencana" help={facts}>{(c) => (
          <FormSelect {...c} value={idOf(src)} onChange={(e) => pick(e.target.value)}>{sources.map((x) => <option key={idOf(x)} value={idOf(x)}>{`${titleOf(x)} (${x.open})`}</option>)}</FormSelect>
        )}</Field> : <p className="m-0 text-sm"><span className="block font-medium [overflow-wrap:anywhere]">{titleOf(src)}</span><span className="text-muted-foreground">{facts}</span></p>}
        <Field label="Jumlah sesi">{(c) => (
          <FormSelect {...c} value={String(many)} onChange={(e) => setN(Number(e.target.value))}>{Array.from({ length: most }, (_, i) => most - i).map((x) => <option key={x} value={String(x)}>{x === most ? `${x} (semua yang tersisa)` : String(x)}</option>)}</FormSelect>
        )}</Field>
        {many > 1 && <Field label="Jarak antar sesi (hari)" help={src.planDays ? `Dokter menetapkan ${src.planDays} hari${src.minDays ? `, jarak dari klinik paling singkat ${src.minDays} hari` : ""}.` : src.minDays ? `Jarak dari klinik paling singkat ${src.minDays} hari.` : "Klinik belum menetapkan jaraknya. Tanyakan ke dokter bila ragu."}>{(c) => <FormInput {...c} lock="digits" maxLength={3} placeholder="Contoh: 14" value={gap || String(days)} onChange={(e) => setGap(e.target.value)} onFocus={(e) => e.currentTarget.select()} />}</Field>}
        <Field label="Sesi pertama mulai">{(c) => <FormDatePicker validateWith={form} {...c} min={today} value={first || src.from} onChange={(e) => setFirst(e.target.value)} />}</Field>
      </FormSection>
      {src.owing && <p role="note" className="m-0 rounded-lg border border-border bg-muted/40 p-3 text-sm">Paket ini belum lunas. Janjinya boleh dibuat sekarang, sesi berikutnya bisa dipakai setelah cicilannya dibayar.</p>}
      <FormSection title="Keinginan pasien" description="Kosongkan bila bebas.">
        <Field label="Hari">{(c) => <FormSelect {...c} value={weekday} onChange={(e) => setWeekday(e.target.value)}><option value="">Hari apa saja</option>{WEEKDAYS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</FormSelect>}</Field>
        <Field label="Jam">{(c) => <FormSelect {...c} value={hour} onChange={(e) => setHour(e.target.value)}><option value="">Jam berapa saja</option>{HOURS.map((h) => <option key={h} value={h}>{`Sekitar ${h.replace(":", ".")}`}</option>)}</FormSelect>}</Field>
        {performers.length > 0 && <Field label="Petugas" help={<LastWith ctx={ctx} branch={branch} patient={patient.id} version={src.versionId!} staff={staff} onPick={setStaff} />}>{(c) => <FormSelect {...c} value={staff} onChange={(e) => setStaff(e.target.value)}><option value="">Siapa saja yang tersedia</option>{performers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormSelect>}</Field>}
      </FormSection>
      <FormSection title="Usulan jadwal" stacked>
        <div id="start" tabIndex={-1} className="min-w-0 scroll-mt-20">
          <CourseRows key={idOf(src)} form={form} ctx={ctx} branch={branch} tz={tz} patient={patient.id} source={idOf(src)} versionId={src.versionId!} first={first || src.from} hour={hour} weekday={weekday} today={today}
            minDays={src.minDays} answers={answers} onCount={onCount} sessions={Array.from({ length: many }, (_, i) => ({ gap: days, staff, name: `Sesi ${i + 1}` }))} />
          {s.fields?.start && <p className="m-0 mt-2 text-xs font-medium text-destructive">{s.fields.start}</p>}
        </div>
      </FormSection>
    </FormColumns>
  );
}
