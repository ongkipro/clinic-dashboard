"use client";
// The Owner grants waiting for this person (DEC-031 D7): who granted it and when, with Terima (prominent) and Tolak. The role exists
// only after Terima. The answer lives here, not in the card: an answered card leaves the list, and its message would leave with it. A second press
// while one is sent is dropped: its refusal ("already answered") would replace the answer.
import { ContextFields } from "../../../components/context-fields";
import type { RenderedContext } from "../../../modules/org/context/context";
import { useActionState } from "react";
import { Button } from "../../../components/ui/button";
import { FormNotice } from "../../../components/ui/form-notice";
import { answerOwnerGrantAction, type OwnerGrantState } from "../../../modules/org/roles/actions";

export function OwnerGrants({ grants, ctx }: { grants: { id: string; grantedBy: string; at: string }[]; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<OwnerGrantState, FormData>(answerOwnerGrantAction, {});
  if (grants.length === 0 && !state.ok && !state.error) return null;
  return (
    <div className="grid gap-3">
      {grants.map((g) => (
        <form key={g.id} action={action} onSubmit={(e) => { if (pending) e.preventDefault(); }} className="grid gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6" aria-label="Penunjukan Owner">
          <input type="hidden" name="id" value={g.id} />
          <ContextFields ctx={ctx} />
          <p className="m-0">
            <span className="font-semibold [overflow-wrap:anywhere]">{g.grantedBy}</span> menunjuk Anda sebagai <span className="font-semibold">Owner</span> pada {g.at}.
          </p>
          <p className="m-0 text-sm text-muted-foreground">Owner bisa melihat dan mengatur seluruh klinik. Peran ini aktif setelah Anda menerimanya.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" name="answer" value="terima" aria-disabled={pending}>
              Terima Peran Owner
            </Button>
            <Button type="submit" name="answer" value="tolak" variant="outline" aria-disabled={pending}>
              Tolak
            </Button>
          </div>
        </form>
      ))}
      <FormNotice answer={state} />
    </div>
  );
}
