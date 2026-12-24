"use client";
// Hitung dari jadwal (N08, STOCK-11): starts one count, without the system quantity, of the items listed under Perlu dihitung.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormNotice } from "../../../../components/ui/form-notice";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { startCountAction, type StockFormState } from "../actions";

export function StartDueForm({ ctx, items }: { ctx: RenderedContext; items: string[] }) {
  const [s, act] = useActionState<StockFormState, FormData>(startCountAction, {});
  const n = s.n ?? 0;
  const [key, setKey] = useState(() => ({ n, id: crypto.randomUUID() }));
  if (key.n !== n) setKey({ n, id: crypto.randomUUID() });
  return (
    <form action={act} aria-label="Hitung item yang jatuh tempo" className="grid min-w-0 justify-items-start gap-2 pt-3">
      <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key.id} /><input type="hidden" name="blind" value="on" />
      {items.map((id) => <input key={id} type="hidden" name="items" value={id} />)}
      <SubmitButton variant="outline">{`Hitung ${items.length} Item Ini`}</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}
