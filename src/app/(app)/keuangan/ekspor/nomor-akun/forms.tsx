"use client";
import { useActionState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../../components/templates/form-page";
import { FormInput } from "../../../../../components/ui/form-input";
import { Key } from "../../../../../components/ui/form-key";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import type { AccountNumber } from "../../../../../modules/accounting/file/numbers";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { account } from "../../buku-besar/labels";
import { type NumbersState, saveNumbersAction } from "./actions";

const GROUPS: [AccountNumber["class"], string, string][] = [["asset", "Harta", "1101.01"], ["liability", "Kewajiban", "2101.01"], ["equity", "Modal", "3101.01"], ["revenue", "Pendapatan", "4101.01"], ["expense", "Beban", "5101.01"]];

export function NumbersForm({ ctx, rows }: { ctx: RenderedContext; rows: AccountNumber[] }) {
  const [s, act, pending] = useActionState<NumbersState, FormData>(saveNumbersAction, {});
  const groups = GROUPS.map(([id, title, example]) => ({ id, title, example, rows: rows.filter((r) => r.class === id) })).filter((g) => g.rows.length > 0);
  const open = rows.filter((r) => r.used && !r.number).length;
  return (
    <form action={act} aria-label="Nomor akun akuntan" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      {open > 0 && <p className="m-0 text-sm font-medium">{open} akun yang dipakai bulan lalu belum punya nomor.</p>}
      {groups.map((g) => (
        <FormSection key={g.id} title={g.title}>
          {g.rows.map((r) => (
            <FormRow key={r.key} label={account(r.label)} htmlFor={`no-${r.key}`} help={r.used && !r.number ? "Dipakai bulan lalu, belum punya nomor" : undefined}>
              <FormInput id={`no-${r.key}`} name={`no:${r.key}`} defaultValue={s.values?.[r.key] ?? r.number ?? ""} maxLength={20} autoComplete="off" placeholder={`Contoh: ${g.example}`} />
            </FormRow>
          ))}
        </FormSection>
      ))}
      <div className="grid min-w-0 gap-3 border-t border-border pt-4">
        <FormNotice answer={s} />
        <FormFoot><SubmitButton aria-disabled={pending}>Simpan Nomor Akun</SubmitButton></FormFoot>
      </div>
    </form>
  );
}
