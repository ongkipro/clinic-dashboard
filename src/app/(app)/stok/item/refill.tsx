"use client";
// Lama Pakai on the item page (P27, rulebook 147): how many days one unit lasts, for the refill reminder. Cosmetics only; the database decides.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { refillDaysAction, type StockFormState } from "../actions";

export function RefillDaysForm({ ctx, item, days, unit }: { ctx: RenderedContext; item: string; days: number | null; unit: string }) {
  const [s, act] = useActionState<StockFormState, FormData>(refillDaysAction, {});
  return (
    <FormSheet label="Atur Lama Pakai" note="Dipakai untuk pengingat isi ulang. Kosongkan bila produk ini tidak perlu diingatkan." answer={s}>{(key, fresh) => (
      <form action={act} key={`d${s.n ?? 0}`} aria-label="Atur lama pakai" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="item" value={item} />
        <Field label={`Satu ${unit} habis dalam berapa hari`} optional>
          {(c) => <FormInput {...c} lock="digits" maxLength={3} name="days" defaultValue={s.values?.days ?? (days === null ? "" : String(days))} placeholder="Contoh: 30" />}
        </Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Lama Pakai" />
      </form>
    )}</FormSheet>
  );
}
