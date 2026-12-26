"use client";
// Pakai Racikan Persediaan (GF-10): what was made ahead and is enough for this patient, the first to expire on top.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FieldGroup } from "../../../components/ui/field";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { GoodsState } from "../stok/run";
import { madeAction } from "./made-actions";
import { IngredientAllergy } from "./rx-forms";

export type MadeChoice = { value: string; label: string; ingredients: string[] };
export function MadeForm({ ctx, dispensing, made, allergies }: { ctx: RenderedContext; dispensing: string; made: MadeChoice[]; allergies: string[] }) {
  const [s, act] = useActionState<GoodsState, FormData>(madeAction, {});
  const [batch, setBatch] = useState(made[0].value), chosen = made.find((m) => m.value === batch);
  return (
    <form action={act} aria-label="Pakai racikan persediaan" className="grid min-w-0 gap-3 border-b border-border pb-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="dispensing" value={dispensing} />
      <FieldGroup title="Sudah ada di persediaan" note="Pakai ini, tidak perlu membuat lagi.">
        {made.map((m) => (
          <label key={m.value} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm">
            <input type="radio" name="batch" value={m.value} defaultChecked={batch === m.value} onChange={() => setBatch(m.value)} className="size-5 shrink-0 accent-primary" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{m.label}<span className="block text-xs text-muted-foreground">{`Berisi ${m.ingredients.join(", ")}`}</span></span>
          </label>
        ))}
        {chosen?.ingredients.map((name) => <IngredientAllergy key={name} allergies={allergies} name={name} />)}
      </FieldGroup>
      <FormNotice answer={s} />
      <SubmitButton className="justify-self-start" pendingLabel="Mencatat…">Pakai Racikan Ini</SubmitButton>
    </form>
  );
}
