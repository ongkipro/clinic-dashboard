"use client";
// One row per session with the day, hour and person that were found (FF-8). Used by Jadwalkan Rangkaian and by Ubah Jadwal of a course (`own`: the
// appointment that moves). Another day for one session moves the ones after it along, except those whose day was chosen by hand. The hidden fields
// `part` belong to the form `form`; a session without a free time posts none.
import { startTransition, useActionState, useCallback, useEffect, useState } from "react";
import { Button } from "../../../../components/ui/button";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT } from "../../../../components/ui/form-styles";
import { LoadingList } from "../../../../components/ui/states";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { daysBetween } from "../../../../modules/scheduling/course/pick";
import { courseAction, type CourseRow, type CourseState } from "../actions";
import { MoveWhole } from "../bersama/whole";
import { PERMIT_MARK, PermitWarning } from "../janji-forms";
import { dateLabel, dayTitle } from "../labels";

export type Session = { gap: number; versionId?: string; staff: string; own?: string; name: string };
type Props = {
  form: string; ctx: RenderedContext; branch: string; tz: string; patient: string; source?: string; sessions: Session[]; first: string; hour: string; weekday: string; today: string;
  minDays: number | null; answers: number; onCount: (found: number, all: number) => void; fixedFirst?: boolean; versionId: string;
};
const WHY: Record<NonNullable<CourseRow["why"]>, string> = { none: "", ends: "Paketnya sudah berakhir sebelum tanggal ini.", far: "Lebih dari setahun ke depan. Buat janjinya nanti." };

export function CourseRows({ form, ctx, branch, tz, patient, source = "", sessions, first, hour, weekday, today, minDays, answers, onCount, fixedFirst = false, versionId }: Props) {
  const [s, act, pending] = useActionState<CourseState, FormData>(courseAction, {});
  const [again, setAgain] = useState(0);
  const [on, setOn] = useState<Record<number, string>>({}); // a day chosen by hand
  const [at, setAt] = useState<Record<number, string>>({}); // an hour chosen by hand
  const [who, setWho] = useState<Record<number, string>>({}); // a person chosen by hand
  const rows = sessions.map((x, k) => [x.versionId ?? "", x.gap, x.staff, on[k] ?? (fixedFirst && k === 0 ? first : ""), x.own ?? ""].join("|"));
  const asked = first ? JSON.stringify([source, first, hour, weekday, rows]) : "";
  const { t, r, b } = ctx;
  useEffect(() => {
    if (!asked) return;
    const [src, d, h, w, list] = JSON.parse(asked) as [string, string, string, string, string[]];
    const wait = setTimeout(() => { // a number that is still being typed asks once
      const f = new FormData();
      for (const [k, v] of Object.entries({ ctx_t: t, ctx_r: r, ctx_b: b, branch, patient, tz, source: src, first: d, hour: h, weekday: w, asked })) f.set(k, v);
      for (const x of list) f.append("row", x);
      startTransition(() => act(f));
    }, 250);
    return () => clearTimeout(wait);
  }, [asked, again, answers, act, t, r, b, branch, patient, tz]);
  const fresh = s.asked === asked && !s.error;
  const found = fresh ? s.rows ?? [] : [];
  const have = found.filter((x) => x.day).length;
  useEffect(() => { onCount(have, sessions.length); }, [have, sessions.length, onCount]);
  if (!asked) return <p className={FIELD_HINT}>Pilih tanggal sesi pertama.</p>;
  if (s.error && s.asked === asked && !pending) return <div className="grid min-w-0 gap-2"><FormNotice answer={s} /><div><Button type="button" variant="outline" size="sm" onClick={() => setAgain((x) => x + 1)}>Cari Lagi</Button></div></div>;
  if (pending || !fresh) return <LoadingList rows={Math.min(sessions.length, 6)} label="Mencari jam kosong untuk semua sesi" />;
  const flagged = new Map<string, { name: string; day: string; invalid: boolean }>();
  return (
    <div className="@container grid min-w-0 gap-3">
      <ol aria-label="Sesi yang diusulkan" className="m-0 grid min-w-0 list-none divide-y divide-border rounded-lg border border-border p-0">
        {found.map((x, k) => {
          const start = x.starts.find((q) => q.start === at[k]) ?? x.starts.find((q) => q.start === x.at);
          const person = start && (start.free.find((p) => p.id === who[k]) ?? start.free.find((p) => p.id === sessions[k].staff) ?? start.free[0]);
          if (person?.permit) flagged.set(person.id, { name: person.name, day: x.day!, invalid: person.permit === "not_valid" });
          const before = found.slice(0, k).findLast((q) => q.day)?.day;
          const near = minDays !== null && before && x.day ? daysBetween(before, x.day) : null;
          const notes = [
            !x.day && (x.why === "none" ? (on[k] || (fixedFirst && k === 0) ? `Tidak ada jam kosong pada ${dayTitle(x.target)}. Pilih tanggal lain.` : `Belum ada jam kosong tiga minggu sejak ${dateLabel(x.target)}. Jadwal petugas mungkin belum dibuat.`) : x.why && WHY[x.why]),
            x.day && x.other && "Petugas yang dipilih tidak ada hari itu, jadi ini petugas lain.",
            near !== null && near < minDays! && `Baru ${near} hari setelah sesi sebelumnya. Jarak dari klinik ${minDays} hari.`,
          ].filter(Boolean);
          return (
            <li key={k} className="grid min-w-0 gap-2 p-3">
              {start && person && <input type="hidden" form={form} name="part" value={`${sessions[k].own ?? versionId}|${start.start}|${person.id}`} />}
              <div className="grid min-w-0 items-center gap-2 @min-[40em]:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_7rem_minmax(0,1.2fr)]">
                <span className="grid min-w-0"><span className="font-medium [overflow-wrap:anywhere]">{sessions[k].name}</span>{x.day && <span className="text-xs text-muted-foreground">{dayTitle(x.day)}</span>}</span>
                <FormDatePicker validateWith={form} aria-label={`Tanggal ${sessions[k].name}`} min={today} value={x.day ?? x.target} onChange={(e) => { const v = e.target.value; if (v) { setOn((o) => ({ ...o, [k]: v })); setAt((o) => ({ ...o, [k]: "" })); } }} />
                {start && person && <>
                  <FormSelect aria-label={`Jam ${sessions[k].name}`} value={start.start} onChange={(e) => { const v = e.target.value; setAt((o) => ({ ...o, [k]: v })); }}>
                    {x.starts.map((q) => <option key={q.start} value={q.start}>{q.label}</option>)}
                  </FormSelect>
                  <FormSelect aria-label={`Petugas ${sessions[k].name}`} value={person.id} onChange={(e) => { const v = e.target.value; setWho((o) => ({ ...o, [k]: v })); }}>
                    {start.free.map((p) => <option key={p.id} value={p.id}>{`${p.name || "Petugas"}${p.permit ? PERMIT_MARK[p.permit] : ""}`}</option>)}
                  </FormSelect>
                </>}
              </div>
              {notes.map((n) => <p key={String(n)} role="status" className="m-0 text-sm text-warning">{n}</p>)}
            </li>
          );
        })}
      </ol>
      {[...flagged].map(([id, x]) => <PermitWarning key={id} invalid={x.invalid} name={x.name || "petugas ini"} date={x.day} />)}
      {Object.keys(on).length + Object.keys(at).length + Object.keys(who).length > 0 && <div><Button type="button" variant="outline" size="sm" onClick={() => { setOn({}); setAt({}); setWho({}); }}>Kembali ke Usulan</Button></div>}
    </div>
  );
}

// Ubah Jadwal of one session: the later ones go along at the same distance (FF-8). All of them move or none.
export function MoveCourse({ members, gaps, patient, hour, minDays, ...p }: Omit<React.ComponentProps<typeof MoveWhole>, "times" | "title" | "description" | "ask"> & {
  patient: string; gaps: number[]; hour: string; minDays: number | null; // gaps: the days between a session and the one before it now
}) {
  const [count, setCount] = useState({ found: 0, all: 0 });
  const onCount = useCallback((found: number, all: number) => setCount((c) => (c.found === found && c.all === all ? c : { found, all })), []);
  return (
    <MoveWhole {...p} members={members} title={`Ubah Jadwal ${members.length} Sesi`} description="Pilih tanggal baru sesi ini. Sesi berikutnya ikut bergeser dengan jarak yang sama." ask={`${members.length} sesi`}
      times={({ form, day, answers, error }) => (
        <div className="grid min-w-0 gap-2">
          <CourseRows form={form} ctx={p.ctx} branch={p.branch} tz={p.tz} patient={patient} versionId="" first={day} hour={hour} weekday="" today={p.today} minDays={minDays} answers={answers} onCount={onCount} fixedFirst
            sessions={members.map((m, k) => ({ gap: gaps[k], versionId: m.versionId, staff: m.performerId, own: m.id, name: m.when }))} />
          {count.found < count.all && <p role="status" className="m-0 text-sm">Semua sesi harus dapat jam sebelum disimpan. Pilih tanggal lain, atau pindahkan hanya sesi ini.</p>}
          {error && <p className="m-0 text-xs font-medium text-destructive">{error}</p>}
        </div>
      )} />
  );
}
