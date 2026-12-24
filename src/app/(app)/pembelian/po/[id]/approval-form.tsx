"use client";
// Minta Persetujuan Owner (0196): one optional note for the owner, posted with the rendered context and an idempotency key.
import { useActionState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { Field } from "../../../../../components/ui/field";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FIELD_TEXTAREA } from "../../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import { Key } from "../../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { type BuyFormState, poRequestAction } from "../../actions";

export function RequestForm({ ctx, po }: { ctx: RenderedContext; po: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(poRequestAction, {});
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Minta persetujuan Owner" className="grid min-w-0 max-w-xl gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="po" value={po} />
      <Field label="Catatan untuk Owner" optional>{(c) => <textarea {...c} name="note" maxLength={500} rows={2} placeholder="Contoh: stok toner habis minggu depan" className={FIELD_TEXTAREA} />}</Field>
      <FormNotice answer={s} />
      <SubmitButton pendingLabel="Mengirim…" className="justify-self-start">Minta Persetujuan Owner</SubmitButton>
    </form>
  );
}
