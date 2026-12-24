"use client";
// The one button of an earlier session (sesi-lalu.tsx); a new key after every answer, so a double press is one request.
import { useActionState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Answer } from "./action-context";
import { sessionMarksAction } from "./session-actions";

export function SessionMarksForm({ ctx, visit, exam, execution, name }: { ctx: RenderedContext; visit: string; exam: string; execution: string; name: string }) {
  const [s, act] = useActionState<Answer, FormData>(sessionMarksAction, {});
  return (
    <form action={act} aria-label={`Pakai titik ${name}`} className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <input type="hidden" name="visit" value={visit} /><input type="hidden" name="exam" value={exam} /><input type="hidden" name="execution" value={execution} />
      <SubmitButton variant="outline">Pakai Titik Ini sebagai Awal</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}
