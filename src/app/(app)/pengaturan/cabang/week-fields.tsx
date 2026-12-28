"use client";
// The seven days of Jam Buka (UX-2), Senin first, with "Terapkan ke semua hari" under it (N07): it copies Senin as filled into the other
// days, only in the form. Nothing is stored until Simpan. The form remounts on every answer, so the copy never outlives one.
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormTimePicker } from "../../../../components/ui/form-time";
import { DAYS } from "./labels";

const WEEK = [1, 2, 3, 4, 5, 6, 0]; // the posted number stays the database's (0 = Minggu)
const PARTS = ["0_open", "0_close", "1_open", "1_close"] as const;
type Day = Record<(typeof PARTS)[number], string>;

/** What pressing the button does with Senin as filled: the copy, or why there is none. */
export function copyMonday(senin: Day): { day?: Day; says: string } {
  if (PARTS.every((k) => !senin[k])) return { says: "Isi jam Senin dulu." };
  if ([0, 1].some((i) => !senin[`${i}_open` as keyof Day] !== !senin[`${i}_close` as keyof Day])) return { says: "Lengkapi jam Buka dan Tutup hari Senin dulu." };
  return { day: senin, says: "Jam Senin sudah disalin ke semua hari, tetapi belum disimpan. Kosongkan hari tutup, lalu tekan Simpan." };
}

/** The state after a press. `n` remounts the copied days, so a press that copies nothing keeps it: what was changed there since stays. */
export type Copied = { n: number; day?: Day; says?: string };
export const pressed = (c: Copied, r: { day?: Day; says: string }): Copied => (r.day ? { n: c.n + 1, ...r } : { ...c, says: r.says });

export function WeekFields({ typed, initial }: { typed: Record<string, string>; initial: { weekday: number; opens: string; closes: string }[] }) {
  const [copy, setCopy] = useState<Copied>({ n: 0 });
  return WEEK.map((d) => {
    const mine = initial.filter((x) => x.weekday === d);
    const copied = d === 1 ? undefined : copy.day;
    const start = (i: number, k: "open" | "close") => copied?.[`${i}_${k}` as keyof Day] ?? typed[`h_${d}_${i}_${k}`] ?? (k === "open" ? mine[i]?.opens : mine[i]?.closes) ?? "";
    return (
      <div key={d} className="grid min-w-0 gap-2.5">
        <fieldset key={copied ? copy.n : 0} className="m-0 grid min-w-0 gap-2.5 border-0 @[42rem]:grid-cols-[5rem_minmax(0,1fr)_minmax(0,1fr)] @[42rem]:gap-4">
          <legend className="float-left p-0 text-sm font-medium text-foreground @[42rem]:pt-7">{DAYS[d]}</legend>
          {[0, 1].map((i) => (
            <div key={i} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))] items-start gap-2 @[42rem]:gap-3">
              {/* No sample time in an empty field: "09:00" in the second pair read as a second, overlapping session. */}
              <Field label={`Buka ${i + 1}`}>{(c) => <FormTimePicker {...c} tzLabel="Waktu cabang" name={`h_${d}_${i}_open`} placeholder="Pilih jam" defaultValue={start(i, "open")} />}</Field>
              <Field label={`Tutup ${i + 1}`}>{(c) => <FormTimePicker {...c} tzLabel="Waktu cabang" allowMidnightEnd name={`h_${d}_${i}_close`} placeholder="Pilih jam" defaultValue={start(i, "close")} />}</Field>
            </div>
          ))}
        </fieldset>
        {d === 1 && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <Button type="button" variant="outline" size="sm" onClick={(e) => {
              const f = new FormData(e.currentTarget.form!);
              const r = copyMonday(Object.fromEntries(PARTS.map((k) => [k, String(f.get(`h_1_${k}`) ?? "")])) as Day);
              setCopy((c) => pressed(c, r));
            }}>Terapkan ke semua hari</Button>
            <p role="status" className="m-0 min-w-0 text-sm text-muted-foreground">{copy.says}</p>
          </div>
        )}
      </div>
    );
  });
}
