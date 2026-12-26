"use client";
// Asks to move the performer commission of one treatment to the person the medical record names; a reason, then Persetujuan.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { correctPerformerAction, type KomisiState } from "../actions";

export function PerformerRequestForm({ ctx, execution, staff, treatment, from, to }: { ctx: RenderedContext; execution: string; staff: string; treatment: string; from: string; to: string }) {
  const [s, act] = useActionState<KomisiState, FormData>(correctPerformerAction, {});
  return (
    <FormSheet label="Pindahkan Komisi" buttonLabel={`Pindahkan komisi ${treatment} dari ${from} ke ${to}`} answer={s}
      note={`Komisi ${treatment} pindah dari ${from} ke ${to} setelah disetujui di Persetujuan.`}>{(key) => (
      <form action={act} key={`p${s.n ?? 0}`} aria-label={`Pindahkan komisi ${treatment}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="execution" value={execution} /><input type="hidden" name="staff" value={staff} />
        <Field label="Alasan">{(c) => <textarea {...c} name="reason" rows={2} required minLength={3} maxLength={500} defaultValue={s.values?.reason ?? ""} placeholder="Contoh: Sesuai koreksi di rekam medis" className={FIELD_TEXTAREA} />}</Field>
        <FormNotice answer={s} />
        <SheetButtons save="Ajukan" />
      </form>
    )}</FormSheet>
  );
}
