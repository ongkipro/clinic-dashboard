"use client";
// Mulai Buku Resmi (0261): the opening balances finance types (cash, bank and the accounts without a list of their own), the one start by the owner, and
// a correction of the opening while its month is open. Typed values survive a refusal: no form is remounted by an answer.
import { cn } from "cn";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot } from "../../../../../components/templates/form-page";
import { Field } from "../../../../../components/ui/field";
import { FormInput } from "../../../../../components/ui/form-input";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormSelect } from "../../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../../kasir/confirm";
import type { FormState } from "../actions";
import { activateAction, correctAction, openingAction } from "./actions";
import { field } from "./labels";

type Act = (p: FormState, f: FormData) => Promise<FormState>;
function useForm(action: Act) {
  const [s, act, pending] = useActionState<FormState, FormData>(action, {});
  const [key, setKey] = useState(() => ({ n: 0, id: crypto.randomUUID() }));
  if (key.n !== (s.n ?? 0)) setKey({ n: s.n ?? 0, id: crypto.randomUUID() });
  return { s, act, pending, key: <input type="hidden" name="key" value={key.id} /> };
}
const form = "grid min-w-0 gap-4";
type Account = { key: string; label: string; class: string };
type Branch = { id: string | null; name: string };

export function OpeningForm({ ctx, startsOn, accounts, branches, values, source }: {
  ctx: RenderedContext; startsOn: string; accounts: Account[]; branches: Branch[]; values: Record<string, number>; source: string;
}) {
  const { s, act, key } = useForm(openingAction);
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Saldo awal" className={form}>
      <ContextFields ctx={ctx} />{key}<input type="hidden" name="starts_on" value={startsOn} />
      {/* a card per branch and one for the company: two across, three where they come out even; the odd last one of two columns takes the row */}
      <div className="@container min-w-0">
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @min-[38em]:grid-cols-2 @min-[38em]:@max-[62em]:[&>:last-child:nth-child(odd)]:col-span-2", branches.length > 2 && branches.length !== 4 && "@min-[62em]:grid-cols-3")}>
        {branches.map((b) => (
          <fieldset key={b.id ?? "-"} className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14em),1fr))] content-start gap-3 rounded-[var(--radius-field)] border border-border p-4">
            <legend className="px-1 text-sm font-medium">{b.name}</legend>
            {accounts.map((a) => (
              <Field key={a.key} label={a.label}>{(c) => (
                <FormInput {...c} lock="digits" preview="rupiah" name={field(a.key, b.id)} defaultValue={values[field(a.key, b.id)] ? String(values[field(a.key, b.id)]) : ""} placeholder="0" />
              )}</Field>
            ))}
          </fieldset>
        ))}
      </div>
      </div>
      <Field label="Sumber angka" className="max-w-[32em]">{(c) => <input {...c} name="source" required minLength={10} maxLength={500} defaultValue={source} placeholder="Misalnya: rekening koran dan hitungan kas akhir bulan" className={FIELD_INPUT} />}</Field>
      <FormNotice answer={s} />
      <FormFoot note="Bisa disimpan lagi sampai Owner memulai buku resmi."><SubmitButton>Simpan Saldo Awal</SubmitButton></FormFoot>
    </form>
  );
}

export function ActivateForm({ ctx, draft, month, blocked }: { ctx: RenderedContext; draft: string; month: string; blocked: string | null }) {
  const { s, act, pending, key } = useForm(activateAction);
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Mulai Buku Resmi" className={form}>
      <ContextFields ctx={ctx} />{key}<input type="hidden" name="draft" value={draft} />
      <FormNotice answer={s} />
      {blocked
        ? <p role="status" className="m-0 text-sm">{`Belum dapat dimulai. ${blocked}`}</p>
        : <ConfirmSubmit label="Mulai Buku Resmi" variant="default" pending={pending}
            ask={() => `Mulai buku resmi dari ${month}? Bulan sebelumnya ditutup, dan langkah ini tidak dapat dibatalkan.`} />}
    </form>
  );
}

export function CorrectForm({ ctx, startsOn, targets }: { ctx: RenderedContext; startsOn: string; targets: { value: string; label: string }[] }) {
  const { s, act, key } = useForm(correctAction);
  // Each correction adds to the opening entry: after one is saved the fields are empty, so a second press cannot book it again. A refusal keeps them.
  const [saved, setSaved] = useState<FormState>({});
  if (s.ok && s !== saved) setSaved(s);
  return (
    <form key={saved.n ?? 0} action={act} onReset={(e) => e.preventDefault()} aria-label="Koreksi saldo awal" className={form}>
      <ContextFields ctx={ctx} />{key}<input type="hidden" name="starts_on" value={startsOn} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t2/page:grid-cols-3">
        <Field label="Akun">{(c) => (
          <FormSelect {...c} name="target" required defaultValue=""><option value="" disabled>Pilih akun</option>{targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</FormSelect>
        )}</Field>
        <Field label="Perubahan">{(c) => (
          <FormSelect {...c} name="direction" required defaultValue=""><option value="" disabled>Pilih</option><option value="more">Bertambah</option><option value="less">Berkurang</option></FormSelect>
        )}</Field>
        <Field label="Jumlah">{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" required placeholder="0" />}</Field>
      </div>
      <Field label="Alasan">{(c) => <input {...c} name="memo" required minLength={10} maxLength={500} placeholder="Tulis alasan singkat" className={FIELD_INPUT} />}</Field>
      <FormNotice answer={s} />
      <FormFoot><SubmitButton>Simpan Koreksi</SubmitButton></FormFoot>
    </form>
  );
}
