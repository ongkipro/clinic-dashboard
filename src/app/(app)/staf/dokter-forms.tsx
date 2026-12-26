"use client";
// Alihkan Rencana (CF-9): the plans of a doctor who left, every one ticked by hand or all at once, to one doctor of the branch. Then "Sudah Dikabari" per patient.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { PaperState } from "../pelimpahan/run";
import { givePlansAction, toldAction } from "./dokter-actions";

type Row = { plan_id: string; patient: string; detail: string };
function useSaid(run: (p: PaperState, f: FormData) => Promise<PaperState>) {
  const announce = useAnnounce();
  return useActionState<PaperState, FormData>(async (p, f) => { const r = await run(p, f); if (r.ok) announce(r.ok); return r; }, {});
}
export function GivePlans({ ctx, staff, branch, plans, doctors }: { ctx: RenderedContext; staff: string; branch: string; plans: Row[]; doctors: { id: string; name: string }[] }) {
  const [s, act] = useSaid(givePlansAction);
  const [on, setOn] = useState<string[]>([]);
  const [to, setTo] = useState("");
  const chosen = plans.filter((x) => on.includes(x.plan_id));
  const all = chosen.length === plans.length;
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Alihkan rencana" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="staff" value={staff} /><input type="hidden" name="branch" value={branch} />
      <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setOn(all ? [] : plans.map((x) => x.plan_id))}>{all ? "Kosongkan Pilihan" : `Pilih Semua (${plans.length})`}</Button>
      <ul aria-label="Rencana yang dialihkan" className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border bg-card p-0">
        {plans.map((x) => (
          <li key={x.plan_id}>
            <label className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-3 px-4 py-2.5">
              <input type="checkbox" name="plan" value={x.plan_id} checked={on.includes(x.plan_id)} onChange={(e) => setOn((v) => (e.target.checked ? [...v, x.plan_id] : v.filter((q) => q !== x.plan_id)))} className="size-5 shrink-0 accent-primary" />
              <span className="grid min-w-0 [overflow-wrap:anywhere]"><span className="text-sm font-medium">{x.patient}</span><span className="text-xs text-muted-foreground">{x.detail}</span></span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="min-w-56"><Field label="Dokter pengganti">{(c) => <FormSelect {...c} name="doctor" required value={to} onValueChange={setTo}><option value="" disabled>Pilih dokter</option>{doctors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormSelect>}</Field></div>
        <SubmitButton>{chosen.length ? `Alihkan ${chosen.length} Rencana` : "Alihkan Rencana"}</SubmitButton>
      </div>
      {s.error && <FormNotice answer={s} />}
    </form>
  );
}
export function Told({ ctx, staff, branch, patient, name }: { ctx: RenderedContext; staff: string; branch: string; patient: string; name: string }) {
  const [s, act] = useSaid(toldAction);
  return (
    <form action={act} aria-label={`Sudah dikabari ${name}`} className="grid min-w-0 gap-1">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="staff" value={staff} /><input type="hidden" name="branch" value={branch} /><input type="hidden" name="patient" value={patient} />
      <SubmitButton variant="outline" size="sm">Sudah Dikabari<span className="sr-only">{` ${name}`}</span></SubmitButton>
      {s.error && <FormNotice answer={s} />}
    </form>
  );
}
