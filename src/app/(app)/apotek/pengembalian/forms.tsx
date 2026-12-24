"use client";
// Pengembalian Bahan forms (PLAN rank 25). The action state lives in the provider around the list: a decided return leaves the list with the same
// answer that decided it, so its own form could not show the result. Discarding asks first (UI-5).
import { createContext, useActionState, useContext, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_LABEL } from "../../../../components/ui/form-styles";
import { RefusalAlert } from "../../../../components/ui/refusal-alert";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { decideAction, type DecideState } from "./actions";

const Decide = createContext<{ s: DecideState; act: (f: FormData) => void; pending: boolean } | null>(null);

export function DecideProvider({ children }: { children: React.ReactNode }) {
  const [s, act, pending] = useActionState<DecideState, FormData>(decideAction, {});
  return <Decide value={{ s, act, pending }}>{children}</Decide>;
}

/** Under the page title. Only a success: a refusal belongs to its row (DecideForm). */
export function DecideNotice() {
  const s = useContext(Decide)?.s;
  return s?.ok ? <FormNotice answer={s} /> : null;
}

export function DecideForm({ ctx, id, label, depots, cold }: { ctx: RenderedContext; id: string; label: string; depots: { id: string; name: string }[]; cold: boolean }) {
  const shared = useContext(Decide);
  if (!shared) throw new Error("DecideForm needs DecideProvider");
  const { s, act, pending } = shared;
  return <Fields {...{ ctx, id, label, depots, cold, act, pending }} n={s.n?.[id] ?? 0} s={s.id === id ? s : {}} />;
}

// The idempotency key: a new one after each known answer, while the depot stays as chosen.
function KeyField() {
  const [key] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={key} />;
}

function Fields({ ctx, id, label, depots, cold, n, s, act, pending }: { ctx: RenderedContext; id: string; label: string; depots: { id: string; name: string }[]; cold: boolean; n: number; s: DecideState; act: (f: FormData) => void; pending: boolean }) {
  const [picked, setDepot] = useState(""); // in state: a refusal must not put the first depot back
  const depot = depots.some((d) => d.id === picked) ? picked : depots[0]?.id ?? "";
  const [kept, setKept] = useState(false); // STOCK-10: asked for materials kept cold
  const field = useId();
  return (
    <form action={act} aria-label={`Keputusan ${label}`} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><KeyField key={n} /><input type="hidden" name="return" value={id} />
      <RefusalAlert state={s} />
      {depots.length > 0 && cold && <label className="flex min-h-[var(--target)] items-center gap-3 text-sm"><input type="checkbox" name="cold" defaultChecked={kept} onChange={(e) => setKept(e.target.checked)} className="size-5 shrink-0" /> Bahan disimpan dingin. Suhunya terjaga selama di ruang</label>}
      <div className="flex min-w-0 flex-wrap items-end gap-2 @min-[52em]:justify-end">
        {depots.length > 0 && (
          <>
            <div className="grid min-w-0 flex-[1_1_14rem] content-start gap-1 sm:max-w-xs">
              <label htmlFor={field} className={FIELD_LABEL}>Depot penerima</label>
              <FormSelect id={field} name="depot" value={depot} onValueChange={setDepot}>
                {depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </FormSelect>
            </div>
            <SubmitButton name="outcome" value="usable" aria-label={`Terima ke stok ${label}`} variant="outline" aria-disabled={pending}>Terima ke Stok</SubmitButton>
          </>
        )}
        <ConfirmSubmit label="Buang" name="outcome" value="waste" variant={depots.length > 0 ? "ghost" : "outline"} ariaLabel={`Buang ${label}`} pending={pending}
          ask={`Buang ${label}? Stok ruang berkurang dan tidak dapat dikembalikan.`} />
      </div>
    </form>
  );
}
