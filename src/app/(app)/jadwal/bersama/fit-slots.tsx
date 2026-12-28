"use client";
// The times at which several services fit one after another (FF-3), and who does each. The hidden fields `part` and the radios belong to the form
// `form`. Used by Janji Baru (new) and by Ubah Jadwal of a whole visit (`moving`).
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { Button } from "../../../../components/ui/button";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { LoadingList } from "../../../../components/ui/states";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { fitAction, type FitPart, type FitState } from "../actions";
import { CHOICE, PERMIT_MARK, PermitWarning } from "../janji-forms";
import { dayTitle, HOURS_BOX } from "../labels";

// `id`: what the posted part names (the service version, or the appointment that moves); `prefer`: the person the patient has now.
export type Wish = { id: string; name: string; versionId: string; staff: string; prefer?: string };
type Props = { form: string; ctx: RenderedContext; branch: string; tz: string; wishes: Wish[]; date: string; onDate: (d: string) => void; answers: number; error?: string; moving?: boolean; wanted?: string; /** the chosen start, "" while none stands */ onStart?: (start: string) => void };

export function FitSlots({ form, ctx, branch, tz, wishes, date, onDate, answers, error, moving = false, wanted = "", onStart }: Props) {
  const [s, act, pending] = useActionState<FitState, FormData>(fitAction, {});
  const [again, setAgain] = useState(0);
  const [at, setAt] = useState(""); // the chosen start
  const [who, setWho] = useState<Record<string, string>>({}); // chosen by hand, per service
  const asked = date ? JSON.stringify([date, branch, wishes.map((w) => [w.id, w.versionId, w.staff])]) : "";
  const { t, r, b } = ctx;
  useEffect(() => {
    if (!asked) return;
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: t, ctx_r: r, ctx_b: b, branch, date, tz, asked })) f.set(k, v);
    for (const [id, version, staff] of JSON.parse(asked)[2] as string[][]) {
      f.append("version", version); f.append("staff", staff);
      if (moving) f.append("moving", id);
    }
    startTransition(() => act(f));
  }, [asked, again, answers, act, t, r, b, branch, date, tz, moving]);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const fits = s.asked === asked ? s.fits ?? [] : [];
  // The hour of Papan, or the one chosen before the services changed, stays chosen when it still fits.
  const picked = fits.find((x) => x.start === at) ?? (at ? fits.find((x) => x.label === hourOf(at, tz)) : fits.find((x) => x.label === wanted));
  const start = picked?.start ?? "";
  useEffect(() => onStart?.(start), [start, onStart]);
  useEffect(() => { box.current?.querySelector("input:checked")?.closest("label")?.scrollIntoView({ block: "nearest" }); }, [start]);
  if (!asked) return <p className={FIELD_HINT}>Pilih tanggal untuk melihat jam yang kosong.</p>;
  if (pending || (!s.error && s.asked !== asked)) return <LoadingList rows={2} label="Memuat jam" />;
  const reload = <div><Button type="button" variant="outline" size="sm" onClick={() => { setAt(""); setAgain((x) => x + 1); }}>Muat Ulang Jam</Button></div>;
  if (s.error) return <div className="grid min-w-0 gap-2"><FormNotice answer={s} />{reload}</div>;
  if (s.days) return <p role="status" data-slot="fit-apart" className="m-0 text-sm">{`Layanan ini perlu jarak ${s.days} hari, jadi tidak bisa dalam satu kedatangan. Buat janji terpisah, atau tanyakan ke dokter.`}</p>;
  if (fits.length === 0) return (
    <div className="grid min-w-0 gap-2" data-slot="fit-full">
      <p role="status" className="m-0 text-sm">{`Tidak ada jam yang cukup untuk ${wishes.length} layanan berurutan pada ${dayTitle(date)}.`}</p>
      {(s.next?.length ?? 0) > 0 ? <div className="grid min-w-0 gap-1">
        <p className={FIELD_HINT}>Tanggal terdekat yang masih bisa:</p>
        <div className="flex flex-wrap gap-2">{s.next!.map((x) => <Button key={x.date} type="button" variant="outline" size="sm" onClick={() => onDate(x.date)}>{x.label}</Button>)}</div>
      </div> : <p className={FIELD_HINT}>Tujuh hari berikutnya juga belum bisa. Pilih petugas lain, atau buat janji terpisah.</p>}
    </div>
  );
  const person = (p: FitPart) => p.free.find((x) => x.id === who[wishes[p.i].id]) ?? p.free.find((x) => x.id === wishes[p.i].prefer) ?? p.free[0];
  const flagged = picked ? [...new Map(picked.parts.map(person).filter((x) => x.permit).map((x) => [x.id, x])).values()] : [];
  const lost = picked ? undefined : at ? hourOf(at, tz) : wanted; // the hour asked for, which does not fit
  return (
    <div className="@container grid min-w-0 gap-3">
      {lost && <p role="status" className="m-0 text-sm">{`Jam ${lost} tidak cukup untuk semua layanan ini. Pilih jam lain.`}</p>}
      <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={error && !picked ? `${id}-e` : undefined}>
        <legend className={FIELD_LABEL}>{`Jam mulai ${dayTitle(date)}`}</legend>
        <div ref={box} className={HOURS_BOX}>
          {fits.map((x) => (
            <label key={x.start} className={CHOICE}>
              <input type="radio" name={`${id}-at`} value={x.start} checked={x === picked} onChange={() => setAt(x.start)} className="shrink-0" />
              <span className="grid min-w-0"><span className="font-semibold tabular-nums">{x.label}</span><span className="text-xs text-muted-foreground tabular-nums">{`selesai ${x.end}`}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {error && !picked && <p id={`${id}-e`} className="m-0 text-xs font-medium text-destructive">{error}</p>}
      {picked && (
        <ol aria-label="Urutan layanan" className="m-0 grid min-w-0 list-none gap-2 rounded-lg border border-border bg-muted/40 p-3">
          {picked.parts.map((p) => {
            const w = wishes[p.i];
            const chosen = person(p);
            return (
              <li key={w.id + p.start} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <input type="hidden" form={form} name="part" value={`${w.id}|${p.start}|${chosen.id}`} />
                <span className="font-semibold tabular-nums">{p.label}</span>
                <span className="min-w-0 flex-1 basis-40 font-medium [overflow-wrap:anywhere]">{w.name}</span>
                {p.free.length === 1 ? <span className="text-muted-foreground">{`${chosen.name}${chosen.permit ? PERMIT_MARK[chosen.permit] : ""}`}</span>
                  : <span className="w-full min-w-0 @min-[34em]:w-60"><FormSelect aria-label={`Petugas untuk ${w.name}`} value={chosen.id} onChange={(e) => { const v = e.target.value; setWho((x) => ({ ...x, [w.id]: v })); }}>
                    {p.free.map((x) => <option key={x.id} value={x.id}>{`${x.name}${x.permit ? PERMIT_MARK[x.permit] : ""}`}</option>)}
                  </FormSelect></span>}
              </li>
            );
          })}
        </ol>
      )}
      {flagged.map((x) => <PermitWarning key={x.id} invalid={x.permit === "not_valid"} name={x.name || "petugas ini"} date={date} />)}
      {reload}
    </div>
  );
}
const hourOf = (iso: string, tz: string) => new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
