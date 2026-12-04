"use client";
// Tetapkan Target (owner only; HYG-NAV-1). Posts the rendered context (HYG-009 B2-1) and a fresh idempotency key (remounted after
// every answer: n). The database decides authority (staff_target_set: owner only).
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { setTargetAction, type TargetState } from "./actions";
import { FormInput } from "../../../../components/ui/form-input";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

export function SetTargetForm({ ctx, staffId, staffName, period, current }: { ctx: RenderedContext; staffId: string; staffName: string; period: string; current: { closing: number; plans: number | null } | null }) {
  const [s, act, pending] = useActionState<TargetState, FormData>(setTargetAction, {});
  const [open, setOpen] = useState(false);
  // HYG-AUDIT-49 (5): a new answer (n moved) that saved closes the form, so its "Target disimpan." shows in the closed state; a refusal
  // keeps the form open with its message. Batal always closes; reopening shows no old refusal (opened: the n the form was opened at).
  const [seen, setSeen] = useState(s.n ?? 0);
  const [opened, setOpened] = useState(s.n ?? 0);
  const id = useId();
  if ((s.n ?? 0) !== seen) {
    setSeen(s.n ?? 0);
    if (s.ok) setOpen(false);
  }
  if (!open) {
    return (
      <div className="grid gap-1">
        {s.ok && <p role="status" className="m-0 text-[0.88rem] text-[var(--success)]">{s.ok}</p>}
        <Button type="button" variant="plain" onClick={() => { setOpened(s.n ?? 0); setOpen(true); }} className="justify-self-start">{current ? "Ubah Target" : "Tetapkan Target"}<span className="sr-only">{` untuk ${staffName}`}</span></Button>
      </div>
    );
  }
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label={`Target ${staffName}`} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key />
      <input type="hidden" name="staff" value={staffId} />
      <input type="hidden" name="period" value={period} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 min-[700px]:grid-cols-2 items-start">
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-c`}>Target nilai closing (Rp)</label>
          <FormInput id={`${id}-c`} name="closing" lock="digits" required defaultValue={current?.closing ?? ""} placeholder="Contoh: 50000000" />
        </div>
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-p`}>Target rencana terpilih (opsional)</label>
          <FormInput id={`${id}-p`} name="plans" lock="digits" defaultValue={current?.plans ?? ""} placeholder="Contoh: 20" />
        </div>
      </div>
      {s.error && (s.n ?? 0) !== opened && <p role="alert" className="m-0 text-[var(--danger)] [overflow-wrap:anywhere]">{s.error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>Simpan Target</Button>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Batal</Button>
      </div>
    </form>
  );
}
