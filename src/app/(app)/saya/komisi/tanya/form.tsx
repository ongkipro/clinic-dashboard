"use client";
import Link from "next/link";
import { useActionState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot } from "../../../../../components/templates/form-page";
import { buttonVariants } from "../../../../../components/ui/button";
import { Field } from "../../../../../components/ui/field";
import { Key } from "../../../../../components/ui/form-key";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FIELD_TEXTAREA } from "../../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { askQuestionAction, type KomisiState } from "../../../komisi/actions";

export function AskForm({ ctx, month, execution, line, back }: { ctx: RenderedContext; month: string; execution?: string; line?: string; back: string }) {
  const [s, act] = useActionState<KomisiState, FormData>(askQuestionAction, {});
  return (
    <form action={act} aria-label="Tanyakan komisi" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <input type="hidden" name="month" value={month} />
      {execution && <input type="hidden" name="execution" value={execution} />}{line && <input type="hidden" name="line" value={line} />}
      <Field label="Pertanyaan" help={execution || line ? "Tanpa nama pasien." : "Sebut tindakan, tanggal, dan jamnya. Tanpa nama pasien."}>{(c) => (
        <textarea {...c} name="body" rows={4} required minLength={3} maxLength={500} defaultValue={s.values?.body ?? ""} placeholder={execution || line ? "Contoh: Tindakan ini saya kerjakan berdua, apakah sudah dihitung?" : "Contoh: Facial tanggal 12 jam 14.00 di ruang 2 tidak ada di daftar saya"} className={FIELD_TEXTAREA} />
      )}</Field>
      <FormNotice answer={s} />
      <FormFoot><Link href={back} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Batal</Link><SubmitButton>Kirim Pertanyaan</SubmitButton></FormFoot>
    </form>
  );
}
