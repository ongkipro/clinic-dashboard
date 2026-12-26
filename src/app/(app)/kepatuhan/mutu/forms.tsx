"use client";
// Isi Hasil: two totals of one indicator (three for the survey). The same sheet corrects a result; what was written before stays as an older version.
import { PencilLine } from "lucide-react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { Indicator, QualityResult } from "../../../../modules/safety/quality";
import { useSaid, useTyped } from "../../keluhan/typed";
import { type QualityState, recordAction } from "./actions";
import { COUNTED, NAME } from "./labels";

export function ResultForm({ ctx, branch, indicator, period, periodName, now }: { ctx: RenderedContext; branch: string; indicator: Indicator; period: string; periodName: string; now?: QualityResult }) {
  const { s, act, typed } = useTyped<QualityState>(useSaid(recordAction));
  const w = COUNTED[indicator];
  const n = (name: string, label: string, first?: number | null, least = 1) => (
    <Field label={label} error={s.fields?.[name]}>{(c) => (
      <input {...c} name={name} type="number" inputMode="numeric" required min={least} max={400000} step={1} placeholder="Contoh: 200" defaultValue={typed(name, first == null ? "" : String(first))} className={FIELD_INPUT} />
    )}</Field>
  );
  return (
    <FormSheet label={`${now ? "Ubah hitungan" : "Isi"} ${NAME[indicator]}`} button={now ? "Ubah Hitungan" : "Isi Hasil"} buttonLabel={`${now ? "Ubah hitungan" : "Isi hasil"} ${NAME[indicator].toLowerCase()}, ${periodName}`}
      note={periodName} icon={<PencilLine aria-hidden="true" />} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={`Hasil ${NAME[indicator].toLowerCase()}, ${periodName}`} className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} />{key}
        <input type="hidden" name="branch" value={branch} /><input type="hidden" name="indicator" value={indicator} /><input type="hidden" name="period" value={period} />
        <input type="hidden" name="seen" value={now?.version ?? 0} />
        <p className="m-0 text-sm text-muted-foreground">{w.about}</p>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2">
          {indicator === "satisfaction" && n("respondents", "Pasien yang mengisi", now?.respondents)}
          {n("observed", w.observed, now?.observed)}
          {n("met", w.met, now?.met, 0)}
        </div>
        {now && <p className="m-0 text-sm text-muted-foreground">Angka sebelumnya tetap tersimpan sebagai riwayat.</p>}
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Hasil" />
      </form>
    )}</FormSheet>
  );
}
