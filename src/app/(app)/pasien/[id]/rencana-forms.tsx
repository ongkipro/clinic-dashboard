"use client";
// Pikir Dulu and Jangan Ditawari Lagi (CF-4): one day and one follow-up on it; an item the patient does not want to hear of again.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type ConsentState, planChoiceAction } from "./actions";

type Ids = { ctx: RenderedContext; patient: string; plan: string };
const Hidden = ({ ctx, patient, plan }: Ids) => <><ContextFields ctx={ctx} /><input type="hidden" name="patient" value={patient} /><input type="hidden" name="plan" value={plan} /></>;

export function ThinkFirst({ min, max, ...ids }: Ids & { min: string; max: string }) {
  const [s, act] = useActionState<ConsentState, FormData>(planChoiceAction, {});
  return (
    <FormSheet label="Pikir Dulu" answer={s} note="Pasien ingin berpikir dulu. Pilih kapan boleh dihubungi. Satu tindak lanjut dibuat untuk hari itu.">{(key, fresh) => (
      <form action={act} key={`t${s.n ?? 0}`} aria-label="Pikir Dulu" className="grid min-w-0 gap-4">
        <Hidden {...ids} />{key}<input type="hidden" name="kind" value="think" />
        <Field label="Hubungi lagi pada">{(c) => <FormDatePicker {...c} name="until_on" required min={min} max={max} defaultValue={fresh ? s.values?.until_on : undefined} />}</Field>
        {fresh && s.error && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}

export function SilentItem({ item, name, silent, ...ids }: Ids & { item: string; name: string; silent: boolean }) {
  const [s, act] = useActionState<ConsentState, FormData>(planChoiceAction, {});
  const label = silent ? "Tawarkan Lagi" : "Jangan Ditawari Lagi";
  return (
    <form action={act} aria-label={`${label}: ${name}`} className="grid min-w-0 gap-1">
      <Hidden {...ids} /><Key key={s.n ?? 0} /><input type="hidden" name="kind" value={silent ? "offer" : "silent"} /><input type="hidden" name="item" value={item} />
      <SubmitButton size="sm" variant="outline" aria-label={`${label}: ${name}`}>{label}</SubmitButton>
      {s.error && <FormNotice answer={s} />}
    </form>
  );
}
