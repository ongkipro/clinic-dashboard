"use client";
// The lock of Tutup Bulan (0286), finance only: one question that names the month and what is still open, then lockAction of Jurnal & Buku Besar. The form stays on
// the page after its answer, so the result is read beside the new state; the key changes after an answer and stays after an unknown outcome.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormNotice } from "../../../../components/ui/form-notice";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { type FormState, lockAction } from "../buku-besar/actions";

export function LockForm({ ctx, period, ask }: { ctx: RenderedContext; period: string; ask: string | null }) {
  const [s, act, pending] = useActionState<FormState, FormData>(lockAction, {});
  const [key, setKey] = useState(() => ({ n: 0, id: crypto.randomUUID() }));
  if (key.n !== (s.n ?? 0)) setKey({ n: s.n ?? 0, id: crypto.randomUUID() });
  return (
    <form action={act} aria-label="Kunci Bulan" className="grid min-w-0 gap-3 empty:hidden">
      <FormNotice answer={s} />
      {ask !== null && (
        <>
          <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key.id} /><input type="hidden" name="period" value={period} />
          <ConfirmSubmit label="Kunci Bulan" variant="default" pending={pending} ask={ask} />
        </>
      )}
    </form>
  );
}
