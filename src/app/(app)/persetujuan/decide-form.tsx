"use client";
// Setujui / Tolak in the Persetujuan detail (UX-26): Setujui is the one prominent action;
// Tolak opens a reason field first (a rejection needs a reason).
import { ContextFields } from "../../../components/context-fields";
import type { RenderedContext } from "../../../modules/org/context/context";
import { useActionState, useState } from "react";
import { Button } from "../../../components/ui/button";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { decideAction, type DecideState } from "./actions";

// `rejectOnly`: the request can only be refused (a retired type, e.g. a late record correction, 0169); the text says why and
// Tolak is the one action, its reason field open.
// `alone`: the only owner answers their own request, so both answers carry a reason (question 51).
// `causes`: the counted batches that differ and have no reason yet (AU-goods-14): one reason for all of them, or its own for a batch.
type Causes = { lines: { id: string; label: string }[]; options: Record<string, string> };
function CauseFields({ causes, typed }: { causes: Causes; typed?: Record<string, string> }) {
  const options = Object.entries(causes.options).map(([k, l]) => <option key={k} value={k}>{l}</option>);
  const one = causes.lines.length === 1;
  return (
    <div className="grid min-w-0 max-w-xl gap-3">
      <Field label="Sebab selisih" help={one ? causes.lines[0].label : `Berlaku untuk ${causes.lines.length} batch yang berselisih.`}>{(c) => (
        <FormSelect {...c} name="cause" required requiredMessage="Pilih sebab selisihnya dulu." defaultValue={typed?.cause ?? ""}><option value="" disabled>Pilih sebab</option>{options}</FormSelect>
      )}</Field>
      {!one && (
        <Disclosure summary="Sebabnya tidak sama" open={Object.keys(typed ?? {}).some((k) => k !== "cause")}>
          <div className="grid min-w-0 gap-3 pt-3">
            {causes.lines.map((l) => (
              <Field key={l.id} label={l.label}>{(c) => <FormSelect {...c} name={`cause:${l.id}`} defaultValue={typed?.[`cause:${l.id}`] ?? ""}><option value="">Sama seperti di atas</option>{options}</FormSelect>}</Field>
            ))}
          </div>
        </Disclosure>
      )}
    </div>
  );
}

export function DecideForm({ id, ctx, rejectOnly, alone = false, causes }: { id: string; ctx: RenderedContext; rejectOnly?: string; alone?: boolean; causes?: Causes }) {
  const [state, action] = useActionState<DecideState, FormData>(decideAction, {});
  const [rejecting, setRejecting] = useState(Boolean(state.reason) || !!rejectOnly);
  // The decision buttons are disabled while one is in flight: a second click would only
  // come back as "sudah diputuskan" over the real result.

  if (state.ok) {
    return <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{state.ok}</p>;
  }
  if (alone) {
    return (
      <form action={action} className="grid gap-3">
        <input type="hidden" name="id" value={id} /><input type="hidden" name="alone" value="1" />
        <ContextFields ctx={ctx} />
        <p className="m-0 text-sm text-foreground">Anda mengajukan ini sendiri dan tidak ada Owner lain. Tulis alasannya. Keputusan ini tampil di Aktivitas Mencurigakan.</p>
        <label className="grid min-w-0 max-w-xl gap-1.5">
          <span className="text-sm font-medium text-foreground">Alasan</span>
          <textarea name="reason" required minLength={10} maxLength={500} rows={3} defaultValue={state.reason} placeholder="Tulis alasan keputusan" className={FIELD_TEXTAREA} />
        </label>
        {state.error && <p role="alert" className="m-0 text-sm text-destructive">{state.error}</p>}
        <div className="flex flex-wrap gap-2">
          <SubmitButton name="decision" value="approve">Setujui</SubmitButton>
          <SubmitButton name="decision" value="reject" variant="outline">Tolak</SubmitButton>
        </div>
      </form>
    );
  }
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="id" value={id} />
      <ContextFields ctx={ctx} />
      {rejectOnly && <p className="m-0 text-sm text-foreground">{rejectOnly}</p>}
      {causes && !rejecting && <CauseFields causes={causes} typed={state.causes} />}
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
            <SubmitButton name="decision" value="reject" variant="destructive">Tolak</SubmitButton>
            {!rejectOnly && <Button type="button" variant="outline" onClick={() => setRejecting(false)}>Batal</Button>}
          </>
        ) : (
          <>
            <SubmitButton name="decision" value="approve">Setujui</SubmitButton>
            {/* One filled action per decision: Setujui. Tolak opens the reason field first. */}
            <Button type="button" variant="outline" onClick={() => setRejecting(true)}>Tolak</Button>
          </>
        )}
      </div>
      {!rejecting && <p className="m-0 text-xs text-muted-foreground">Tolak meminta alasan penolakan.</p>}
    </form>
  );
}
