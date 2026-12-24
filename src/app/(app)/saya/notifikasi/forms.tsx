"use client";
// Tandai Selesai (HYG-NAV-1): one outline button per row (the prominent action stays reserved), above the link that covers the
// row. The row leaves the open list with the answer, so a success is said above the list. Posts the rendered context.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { useAnnounce } from "../../../../components/ui/announcer";
import { Button } from "../../../../components/ui/button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type SwitchState, switchAction } from "../../../../modules/org/context/actions";
import { type AckState, ackAction } from "./actions";

export function AckForm({ ctx, id, label }: { ctx: RenderedContext; id: string; label: string }) {
  const announce = useAnnounce();
  const [s, act, pending] = useActionState<AckState, FormData>(async (p, f) => {
    const r = await ackAction(p, f);
    if (!r.error) announce(`Ditandai selesai: ${label}.`);
    return r;
  }, {});
  return (
    <form action={act} key={`a${s.n ?? 0}`} className="relative z-[1] grid min-w-0 gap-1">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="outline" size="sm" disabled={pending} className="justify-self-start">Tandai Selesai<span className="sr-only">{`: ${label}`}</span></Button>
      {s.error && <p role="alert" className="m-0 text-sm font-medium text-destructive">{s.error}</p>}
    </form>
  );
}

// A notice of another branch: works there from now on and comes back to this list (`from`, as the header's switch does), where the row opens its page.
export function ToBranch({ ctx, branch }: { ctx: RenderedContext; branch: { id: string; name: string } }) {
  const [s, act, pending] = useActionState<SwitchState, FormData>(switchAction, {});
  return (
    <form action={act} className="relative z-[1] grid min-w-0 gap-1">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="kind" value="branch" />
      <input type="hidden" name="value" value={branch.id} />
      <input type="hidden" name="from" value="/saya/notifikasi" />
      <Button type="submit" variant="outline" size="sm" disabled={pending} className="justify-self-start">Pindah Cabang<span className="sr-only">{`: ${branch.name}`}</span></Button>
      {s.error && <p role="alert" className="m-0 text-sm font-medium text-destructive">{s.error}</p>}
    </form>
  );
}
