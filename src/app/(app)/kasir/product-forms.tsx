"use client";
// "Tidak diambil" at the cashier (P03, rulebook 27): one press marks the item, one press takes the mark back. The pharmacist takes the item off the queue.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { declineProductAction, type KasirFormState } from "./actions";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
export function DeclineForm({ ctx, dispensing, name, declined }: { ctx: RenderedContext; dispensing: string; name: string; declined: boolean }) {
  const [s, act] = useActionState<KasirFormState, FormData>(declineProductAction, {});
  const label = declined ? "Jadi Diambil" : "Tidak Diambil";
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label={`${label}: ${name}`} className="grid min-w-0 justify-items-end gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="dispensing" value={dispensing} />
      {declined && <input type="hidden" name="undo" value="1" />}
      <FormNotice answer={s} />
      <SubmitButton variant="outline" size="sm" aria-label={`${label}: ${name}`} pendingLabel="Menyimpan…">{label}</SubmitButton>
    </form>
  );
}
