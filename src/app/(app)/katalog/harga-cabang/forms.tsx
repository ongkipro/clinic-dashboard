"use client";
// Harga Cabang forms (UX-25, PR-42, T-035): the Owner's price form (branch, a price or "kembali ke
// harga normal", the date it applies from in the branch's timezone, reason) and Batalkan for a
// scheduled change. The database decides; the form only collects the input.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { cancelPriceAction, type HargaState, setPriceAction } from "./actions";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { RupiahField, TextField } from "../form-parts";
import { ConfirmSubmit } from "../../kasir/confirm";

type Props = { ctx: RenderedContext; itemId: string; branches: { id: string; name: string; timezone: string }[]; today: Record<string, string> };

// React resets a form after its action runs, which put a controlled <select> back to its first option
// in the DOM while the component state kept the chosen branch (the next submit posted the wrong branch;
// T-035 browser run 2). The fields therefore live in a child remounted after every submission, from the
// values the action returned, so what is shown is what is posted.
export function PriceForm(props: Props) {
  // The key of the sending. It changes with every known answer; after an unclear one, or a refusal before the database, it stays, so pressing again cannot store the price twice.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState<HargaState & { n: number }, FormData>(
    async (prev, f) => {
      const r = await setPriceAction(prev, f);
      if (!r.unknown) setKey(crypto.randomUUID());
      return { ...r, n: prev.n + 1 };
    },
    { n: 0 },
  );
  return <PriceFields key={state.n} {...props} sending={key} state={state} action={action} pending={pending} />;
}

function PriceFields({ ctx, itemId, branches, today, sending, state, action, pending }: Props & { sending: string; state: HargaState & { n: number }; action: (f: FormData) => void; pending: boolean }) {
  const v = state.values ?? {};
  const [branch, setBranch] = useState(v.branch ?? (branches.length === 1 ? branches[0].id : ""));
  const [mode, setMode] = useState(v.mode ?? "price");
  return (
    <form action={action} className="grid min-w-0 gap-4" aria-label="Atur harga cabang">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="item" value={itemId} />
      <input type="hidden" name="key" value={sending} />
      <div className="grid min-w-0 items-start gap-4 @t2/page:grid-cols-2 @t2/page:gap-x-6 @t5/page:grid-cols-4">
        <Field label="Cabang">
          {(c) => (
            <FormSelect {...c} name="branch" value={branch} onChange={(e) => setBranch(e.target.value)} required>
              <option value="">Pilih cabang</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </FormSelect>
          )}
        </Field>
        <Field label="Berlaku mulai" help={branch ? `Tanggal menurut jam cabang (${branches.find((b) => b.id === branch)?.timezone.replace("Asia/", "") ?? ""}). Hari ini berarti langsung berlaku.` : "Pilih cabang dulu."} error={state.fields?.from}>
          {(c) => <FormDatePicker {...c} name="from" min={today[branch]} defaultValue={v.from ?? today[branch] ?? ""} key={branch}  />}
        </Field>
        <fieldset className="grid min-w-0 gap-1 border-0 p-0">
          <legend className="text-sm font-medium">Harga</legend>
          <label className="flex min-h-[var(--target)] items-center gap-3">
            <input type="radio" name="mode" value="price" className="size-5 shrink-0" checked={mode === "price"} onChange={() => setMode("price")} />
            Harga khusus cabang
          </label>
          <label className="flex min-h-[var(--target)] items-center gap-3">
            <input type="radio" name="mode" value="normal" className="size-5 shrink-0" checked={mode === "normal"} onChange={() => setMode("normal")} />
            Kembali ke harga normal
          </label>
        </fieldset>
        {/* Hidden, not removed: a typed price is still there when the choice goes back. The action reads it only for a branch price. */}
        <div hidden={mode !== "price"}>
          <RupiahField name="price" label="Harga cabang (Rp)" value={v.price ?? ""} placeholder="Contoh: 350.000" help="Minimal Rp1. Harga gratis hanya lewat diskon atau pembebasan." error={state.fields?.price} />
        </div>
        <div className="min-w-0 @t2/page:col-span-2">
          <TextField name="reason" label="Alasan" value={v.reason ?? ""} placeholder="Tulis alasan perubahan harga" error={state.fields?.reason} />
        </div>
      </div>
      <FormNotice answer={state} />
      {/* The remount after an answer takes the pressed button away: its successor gets the focus, unless the answer names a field. */}
      <FormFoot><SubmitButton aria-disabled={pending} autoFocus={state.n > 0 && !state.fields}>Simpan Harga</SubmitButton></FormFoot>
    </form>
  );
}

// HYG-AUDIT-49 (2): cancelling a scheduled price asks first, naming the branch, the price and the date (label); the answer remounts the
// control (n), which closes the question.
export function CancelScheduled({ ctx, itemId, id, label }: { ctx: RenderedContext; itemId: string; id: string; label: string }) {
  const [state, action, pending] = useActionState<HargaState & { n: number }, FormData>(
    async (prev, f) => ({ ...(await cancelPriceAction(prev, f)), n: prev.n + 1 }),
    { n: 0 },
  );
  return (
    <form action={action} className="grid gap-1" aria-label={`Batalkan jadwal ${label}`}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="item" value={itemId} />
      <ConfirmSubmit key={state.n} label="Batalkan" variant="outline" pending={pending}
        ask={`Batalkan jadwal harga ${label}? Harga cabang tetap seperti sekarang pada tanggal itu.`} />
      <FormNotice answer={state} />
    </form>
  );
}
