"use client";
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { answerQuestionAction, type KomisiState } from "../actions";

export function AnswerForm({ ctx, question, staff }: { ctx: RenderedContext; question: string; staff: string }) {
  const [s, act] = useActionState<KomisiState, FormData>(answerQuestionAction, {});
  return (
    <FormSheet label="Jawab" buttonLabel={`Jawab pertanyaan ${staff}`} answer={s} note={`${staff} membaca jawaban ini di Komisi Saya. Jawaban tidak bisa diubah setelah dikirim.`}>{(key) => (
      <form action={act} key={`q${s.n ?? 0}`} aria-label={`Jawab pertanyaan ${staff}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="question" value={question} />
        <Field label="Jawaban">{(c) => <textarea {...c} name="answer" rows={3} required minLength={3} maxLength={500} defaultValue={s.values?.answer ?? ""} placeholder="Contoh: Tagihannya baru dibayar sebagian, komisinya masuk setelah lunas" className={FIELD_TEXTAREA} />}</Field>
        <FormNotice answer={s} />
        <SheetButtons save="Kirim Jawaban" />
      </form>
    )}</FormSheet>
  );
}
