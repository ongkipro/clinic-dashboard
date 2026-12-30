"use client";
// "Ya, Panggil" under the question of calledMeanwhile: the same call once more, to the room the question named.
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import type { RenderedContext } from "../../../modules/org/context/context";

export function CallAgain({ ctx, action, answer, pending, label, fields }: {
  ctx: RenderedContext; action: (f: FormData) => void; answer: { error?: string; again?: string; n?: number }; pending: boolean; label: string; fields: Record<string, string>;
}) {
  return (
    <form action={action} key={`a${answer.n ?? 0}`} aria-label={`Panggil lagi ${label}`} className="min-w-0">
      <ContextFields ctx={ctx} /><Key />
      {Object.entries({ ...fields, room: answer.again!, again: "on" }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <FormNotice answer={answer}><Button type="submit" variant="outline" className="justify-self-start" aria-disabled={pending}>{pending ? "Memanggil…" : "Ya, Panggil"}</Button></FormNotice>
    </form>
  );
}
