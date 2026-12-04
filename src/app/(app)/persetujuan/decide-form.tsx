"use client";
// Setujui / Tolak in the Persetujuan detail (UX-26): Setujui is the one prominent action;
// Tolak opens a reason field first (a rejection needs a reason).
import { ContextFields } from "../../../components/context-fields";
import type { RenderedContext } from "../../../modules/org/context/context";
import { useActionState, useState } from "react";
import { Button } from "../../../components/ui/button";
import { FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { decideAction, type DecideState } from "./actions";

// `rejectOnly`: the request can only be refused (a retired type, e.g. a late record correction, 0169); the text says why and
// Tolak is the one action, its reason field open.
export function DecideForm({ id, ctx, rejectOnly }: { id: string; ctx: RenderedContext; rejectOnly?: string }) {
  const [state, action, pending] = useActionState<DecideState, FormData>(decideAction, {});
  const [rejecting, setRejecting] = useState(Boolean(state.reason) || !!rejectOnly);
  // The decision buttons are disabled while one is in flight: a second click would only
  // come back as "sudah diputuskan" over the real result.

  if (state.ok) {
    return <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{state.ok}</p>;
  }
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="id" value={id} />
      <ContextFields ctx={ctx} />
      {rejectOnly && <p className="m-0 text-sm text-foreground">{rejectOnly}</p>}
      {rejecting && (
        <label className="grid min-w-0 max-w-xl gap-1.5">
          <span className="text-sm font-medium text-foreground">Alasan penolakan</span>
          <textarea
            name="reason"
            required
            minLength={3}
            maxLength={500}
            rows={3}
            defaultValue={state.reason}
            placeholder="Tulis alasan penolakan"
            className={FIELD_TEXTAREA}
          />
        </label>
      )}
      {state.error && <p role="alert" className="m-0 text-sm text-destructive">{state.error}</p>}
      <div className="flex flex-wrap gap-2">
        {rejecting ? (
          <>
            <Button type="submit" name="decision" value="reject" variant="destructive" disabled={pending}>
              {pending ? "Menyimpan…" : "Tolak"}
            </Button>
            {!rejectOnly && <Button type="button" variant="outline" onClick={() => setRejecting(false)}>Batal</Button>}
          </>
        ) : (
          <>
            <Button type="submit" name="decision" value="approve" disabled={pending}>
              {pending ? "Menyimpan…" : "Setujui"}
            </Button>
            {/* One filled action per decision: Setujui. Tolak opens the reason field first. */}
            <Button type="button" variant="outline" onClick={() => setRejecting(true)}>Tolak</Button>
          </>
        )}
      </div>
      {!rejecting && <p className="m-0 text-xs text-muted-foreground">Tolak meminta alasan penolakan.</p>}
    </form>
  );
}
