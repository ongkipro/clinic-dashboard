"use client";
// Tetapkan Target (owner only; HYG-NAV-1). Posts the rendered context (HYG-009 B2-1) and the sheet's idempotency key (a new one after
// every answer: n). The database decides authority (staff_target_set: owner only).
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { FormSheet, SheetButtons } from "../../komisi/form-sheet";
import { setTargetAction, type TargetState } from "./actions";

export function SetTargetForm({ ctx, staffId, staffName, period, current }: { ctx: RenderedContext; staffId: string; staffName: string; period: string; current: { closing: number; plans: number | null } | null }) {
  const [s, act] = useActionState<TargetState, FormData>(setTargetAction, {});
  const label = current ? "Ubah Target" : "Tetapkan Target";
  // HYG-AUDIT-49 (5): a save closes the sheet and its "Target disimpan." shows beside the button; a refusal keeps it open with its message,
  // and what was typed; reopening shows no old refusal and the stored target again (fresh).
  return (
    <FormSheet label={`${label} · ${staffName}`} button={label} buttonLabel={`${label} untuk ${staffName}`} answer={s}
      note="Target dibandingkan dengan nilai closing BC pada periode ini.">{(key, fresh) => (
      <form action={act} key={`t${s.n ?? 0}`} aria-label={`Target ${staffName}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <input type="hidden" name="staff" value={staffId} />
        <input type="hidden" name="period" value={period} />
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2">
          <Field label="Target nilai closing (Rp)">{(c) => <FormInput {...c} name="closing" lock="digits" preview="rupiah" required defaultValue={(fresh ? s.values?.closing : undefined) ?? current?.closing ?? ""} placeholder="Contoh: 50000000" />}</Field>
          <Field label="Target rencana terpilih (opsional)">{(c) => <FormInput {...c} name="plans" lock="digits" defaultValue={(fresh ? s.values?.plans : undefined) ?? current?.plans ?? ""} placeholder="Contoh: 20" />}</Field>
        </div>
        {fresh && s.error && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Target" />
      </form>
    )}</FormSheet>
  );
}
