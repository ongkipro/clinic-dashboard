"use client";
// Jadikan Lead in the side panel of a conversation without an open lead (PLAN 4).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import type { RenderedContext } from "../../../modules/org/context/context";
import { chatLeadAction, type ChatLeadState } from "./lead-action";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
export function ChatLeadForm({ ctx, conversation }: { ctx: RenderedContext; conversation: string }) {
  const [s, act, pending] = useActionState<ChatLeadState, FormData>(chatLeadAction, {});
  return (
    <form action={act} key={s.n ?? 0} aria-label="Jadikan lead" className="grid min-w-0 gap-1.5">
      <ContextFields ctx={ctx} /><Key />
      <input type="hidden" name="conversation" value={conversation} />
      <Button type="submit" variant="outline" className="justify-self-start" aria-disabled={pending}>{pending ? "Menyimpan…" : "Jadikan Lead"}</Button>
      <p className="m-0 text-xs text-muted-foreground">Cabang dan sumber WhatsApp ikut tersimpan.</p>
      <RefusalAlert state={s} />
    </form>
  );
}
