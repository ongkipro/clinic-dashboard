"use client";
// Jurnal Manual (UX-22 ▸ Buku Besar; T-105), finance only; the month lock is on Tutup Bulan (../tutup-bulan). It posts its rendered context (HYG-009 B2-1) and a fresh
// idempotency key after every answer (n). Jurnal Manual holds its key outside the form, so Tutup always closes it and opening it again
// keeps the key (as FormSheet does): after an unknown outcome a second press replays instead of posting twice.
import { Plus } from "lucide-react";
import { createContext, useActionState, useContext, useEffect, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { type FormState, manualAction, reverseAction } from "./actions";
import { FormSelect, FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";

const LINES = 20; // ledger_manual_post takes 2 to 20
const input = FIELD_INPUT;
const focusIt = (e: HTMLElement | null) => e?.focus(); // one function, so it runs when the element appears and not on every render

// The button stands on the line of the title, the form over the full width in the page: one state for both, so a refusal that arrives after Tutup
// still opens the form.
const Desk = createContext<{ open: boolean; setOpen: (v: boolean) => void; closed: boolean; setClosed: (v: boolean) => void }>({ open: false, setOpen: () => {}, closed: false, setClosed: () => {} });
export function ManualJournalDesk({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(false); // after Tutup the focus goes back to the button that opened the form
  return <Desk value={{ open, setOpen, closed, setClosed }}>{children}</Desk>;
}
export function ManualJournalButton() {
  const { open, setOpen, closed } = useContext(Desk);
  return open ? null : <Button type="button" ref={closed ? focusIt : undefined} onClick={() => setOpen(true)}><Plus aria-hidden="true" />Jurnal Manual</Button>;
}
export function ManualJournalForm({ ctx, accounts, branches, today }: {
  ctx: RenderedContext; accounts: { key: string; label: string }[]; branches: { id: string; name: string }[]; today: string;
}) {
  const [s, act, pending] = useActionState<FormState, FormData>(manualAction, {});
  const { open, setOpen, setClosed } = useContext(Desk);
  const [count, setCount] = useState(4); // lines on the form
  const v = s.values ?? {};
  const n = s.n ?? 0;
  const [key, setKey] = useState(() => ({ n, id: crypto.randomUUID() }));
  if (key.n !== n) setKey({ n, id: crypto.randomUUID() });
  const [seen, setSeen] = useState(s);
  if (seen !== s) {
    setSeen(s);
    if (!s.error) setCount(4);
  }
  useEffect(() => { if (s.error) setOpen(true); }, [s, setOpen]);
  if (!open) return s.ok ? <FormNotice answer={s} /> : null;
  return (
    <section aria-label="Jurnal Manual" tabIndex={-1} ref={focusIt} className="scroll-mt-20 outline-none grid w-full min-w-0 gap-4 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6">
      <h3 className="m-0 min-w-0 text-base font-semibold text-foreground">Jurnal Manual</h3>
      <form action={act} key={`m${s.n ?? 0}`} aria-label="Jurnal Manual" className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key.id} />
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 min-[700px]:grid-cols-2 items-start">
          <Field label="Tanggal">{(c) => <FormDatePicker {...c} name="date" defaultValue={v.date ?? today} max={today} required  />}</Field>
          <Field label="Keterangan">{(c) => <input {...c} name="memo" minLength={10} maxLength={500} defaultValue={v.memo ?? ""} placeholder="Minimal 10 huruf" required className={input} />}</Field>
        </div>
        <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
          <legend className="mb-2 text-sm font-medium">Baris jurnal (debit = kredit)</legend>
          {Array.from({ length: count }, (_, i) => i).map((i) => (
            <div key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 min-[900px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-start">
              <Field label={`Akun baris ${i + 1}`}>{(c) => (
                <FormCombobox {...c} name={`account${i}`} defaultValue={v[`account${i}`] ?? ""} required={i < 2} searchPlaceholder="Cari akun buku besar…">
                  <option value="">Pilih akun</option>
                  {accounts.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
                </FormCombobox>
              )}</Field>
              <Field label={`Cabang baris ${i + 1}`}>{(c) => (
                <FormSelect {...c} name={`branch${i}`} defaultValue={v[`branch${i}`] ?? ""}>
                  <option value="">Tanpa cabang</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </FormSelect>
              )}</Field>
              <Field label={`Debit baris ${i + 1}`}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name={`debit${i}`} defaultValue={v[`debit${i}`] ?? ""} placeholder="0" />}</Field>
              <Field label={`Kredit baris ${i + 1}`}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name={`credit${i}`} defaultValue={v[`credit${i}`] ?? ""} placeholder="0" />}</Field>
            </div>
          ))}
          {count < LINES && <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setCount(count + 1)}><Plus aria-hidden="true" />Tambah Baris</Button>}
        </fieldset>
        <FormNotice answer={s} />
        <div className="flex min-w-0 flex-wrap justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={() => { setOpen(false); setClosed(true); }}>Tutup</Button>
          <Button type="submit" aria-disabled={pending}>Simpan Jurnal</Button>
        </div>
      </form>
    </section>
  );
}

/** Balik Jurnal on the page of a manual journal. `fixed`: its day may not be chosen (a correction of the opening entry). */
export function ReverseJournalForm({ ctx, entry, title, day, min, today, fixed }: { ctx: RenderedContext; entry: string; title: string; day: string; min: string; today: string; fixed: boolean }) {
  const [s, act, pending] = useActionState<FormState, FormData>(reverseAction, {});
  const n = s.n ?? 0;
  const [key, setKey] = useState(() => ({ n, id: crypto.randomUUID() }));
  if (key.n !== n) setKey({ n, id: crypto.randomUUID() });
  return (
    <form action={act} key={`b${n}`} aria-label="Balik Jurnal" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key.id} /><input type="hidden" name="entry" value={entry} />
      {fixed ? <input type="hidden" name="date" value={day} />
        : <Field label="Tanggal pembalik">{(c) => <FormDatePicker {...c} name="date" defaultValue={s.values?.date ?? day} min={min} max={today} required />}</Field>}
      <Field label="Alasan">{(c) => <textarea {...c} name="memo" rows={3} minLength={10} maxLength={500} required defaultValue={s.values?.memo ?? ""} placeholder="Contoh: salah pilih akun, seharusnya Bank" className={`${input} py-2`} />}</Field>
      <FormNotice answer={s} />
      <ConfirmSubmit label="Balik Jurnal" pending={pending} ask={`Balik ${title}? Jurnal pembalik dicatat dengan debit dan kredit ditukar. Keduanya tetap tersimpan.`} />
    </form>
  );
}
