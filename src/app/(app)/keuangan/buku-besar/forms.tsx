"use client";
// Jurnal Manual and Kunci Periode (UX-22 ▸ Buku Besar; T-105), finance only. Each posts its rendered context (HYG-009 B2-1) and a fresh
// idempotency key (remounted after every answer: n).
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type FormState, lockAction, manualAction } from "./actions";
import { FormSelect, FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormDatePicker, FormMonthPicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { RefusalAlert } from "../../../../components/ui/refusal-alert";
import { ConfirmSubmit } from "../../kasir/confirm";

const input = FIELD_INPUT;

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
function Result({ s }: { s: FormState }) {
  return (
    <>
      <RefusalAlert state={s} />
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{s.ok}</p>}
    </>
  );
}

export function ManualJournalForm({ ctx, accounts, branches, today }: {
  ctx: RenderedContext; accounts: { key: string; label: string }[]; branches: { id: string; name: string }[]; today: string;
}) {
  const [s, act, pending] = useActionState<FormState, FormData>(manualAction, {});
  const [open, setOpen] = useState(false);
  const id = useId();
  const v = s.values ?? {};
  if (!open && !s.error && !pending) {
    return (
      <div className="grid min-w-0 content-start gap-1">
        {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{s.ok}</p>}
        <Button type="button" variant="secondary" onClick={() => setOpen(true)} className="justify-self-start">Jurnal Manual</Button>
      </div>
    );
  }
  return (
    <section aria-label="Jurnal Manual" className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 min-w-0 text-[1.1rem] font-semibold">Jurnal Manual</h3>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Tutup</Button>
      </div>
      <form action={act} key={`m${s.n ?? 0}`} aria-label="Jurnal Manual" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key />
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 min-[700px]:grid-cols-2 items-start">
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-d`}>Tanggal</label>
            <FormDatePicker id={`${id}-d`} name="date" defaultValue={v.date ?? today} max={today} required  /></div>
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-m`}>Keterangan</label>
            <input id={`${id}-m`} name="memo" minLength={10} maxLength={500} defaultValue={v.memo ?? ""} placeholder="Tulis keterangan jurnal (minimal 10 karakter)" required className={input} /></div>
        </div>
        <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
          <legend className="mb-1 font-semibold">Baris jurnal (debit = kredit)</legend>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 min-[900px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-start">
              <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-a${i}`}>{`Akun baris ${i + 1}`}</label>
                <FormCombobox id={`${id}-a${i}`} name={`account${i}`} defaultValue={v[`account${i}`] ?? ""} required={i < 2} searchPlaceholder="Cari akun buku besar…">
                  <option value="">Pilih akun</option>
                  {accounts.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
                </FormCombobox></div>
              <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-b${i}`}>{`Cabang baris ${i + 1}`}</label>
                <FormSelect id={`${id}-b${i}`} name={`branch${i}`} defaultValue={v[`branch${i}`] ?? ""}>
                  <option value="">Tanpa cabang</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </FormSelect></div>
              <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-dr${i}`}>{`Debit baris ${i + 1}`}</label>
                <FormInput id={`${id}-dr${i}`} lock="digits" name={`debit${i}`} defaultValue={v[`debit${i}`] ?? ""} placeholder="0" /></div>
              <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-cr${i}`}>{`Kredit baris ${i + 1}`}</label>
                <FormInput id={`${id}-cr${i}`} lock="digits" name={`credit${i}`} defaultValue={v[`credit${i}`] ?? ""} placeholder="0" /></div>
            </div>
          ))}
        </fieldset>
        <Result s={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Jurnal</Button>
      </form>
    </section>
  );
}

// Locking is append-only and the picker defaults to last month, so the lock asks first, naming the month (HYG-AUDIT-39 W7).
const longMonth = (ym: string) => (/^\d{4}-\d{2}$/.test(ym)
  ? new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`)) : "bulan ini");
export function LockPeriodForm({ ctx, maxPeriod }: { ctx: RenderedContext; maxPeriod: string }) {
  const [s, act, pending] = useActionState<FormState, FormData>(lockAction, {});
  const id = useId();
  return (
    <form action={act} key={`l${s.n ?? 0}`} aria-label="Kunci Periode" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key />
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-p`}>Bulan yang dikunci</label>
          <FormMonthPicker id={`${id}-p`} name="period" max={maxPeriod} defaultValue={maxPeriod} required  /></div>
        <ConfirmSubmit label="Kunci Periode" variant="secondary" pending={pending}
          ask={(f) => `Kunci ${longMonth(String(f.get("period") ?? ""))}? Periode yang dikunci tidak dapat dibuka lagi.`} />
      </div>
      <Result s={s} />
    </form>
  );
}
