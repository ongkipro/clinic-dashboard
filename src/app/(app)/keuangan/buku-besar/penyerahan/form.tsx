"use client";
// Finance settles one product handed over without a bill (0256): the reason, the bill line when there is one, and a note.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { Disclosure } from "../../../../../components/ui/disclosure";
import { Field } from "../../../../../components/ui/field";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormSelect } from "../../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import type { FormState } from "../actions";
import { settleAction } from "./actions";
import { CAUSE, CAUSE_EFFECT, type Cause } from "./labels";

export function SettleForm({ ctx, id, name, causes, lines }: { ctx: RenderedContext; id: string; name: string; causes: Cause[]; lines: { id: string; label: string }[] }) {
  const [s, act] = useActionState<FormState, FormData>(settleAction, {});
  const [cause, setCause] = useState<Cause | "">("");
  const [line, setLine] = useState("");
  const [key, setKey] = useState(() => ({ n: 0, id: crypto.randomUUID() }));
  if (key.n !== (s.n ?? 0)) setKey({ n: s.n ?? 0, id: crypto.randomUUID() });
  if (s.ok) return <FormNotice answer={s} />;
  const pickLine = cause === "billed_unlinked" || (cause === "partial_unit" && lines.length > 0);
  return (
    <Disclosure summary={<>Selesaikan<span className="sr-only">{` ${name}`}</span></>}>
      <form action={act} onReset={(e) => e.preventDefault()} aria-label={`Selesaikan ${name}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 pb-2 @t3/page:grid-cols-2 @t3/page:[&>:not([data-slot=field])]:col-span-full">
        <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key.id} /><input type="hidden" name="dispensing" value={id} />
        <Field label="Yang terjadi">{(c) => (
          <FormSelect {...c} name="cause" required value={cause} onChange={(e) => setCause(e.target.value as Cause)}>
            <option value="" disabled>Pilih yang terjadi</option>
            {causes.map((x) => <option key={x} value={x}>{CAUSE[x]}</option>)}
          </FormSelect>
        )}</Field>
        {cause && <p className="m-0 max-w-[65ch] text-sm">{CAUSE_EFFECT[cause]}</p>}
        {pickLine && (
          <Field label={cause === "partial_unit" ? "Baris tagihan (opsional)" : "Baris tagihan"} help="Hanya baris pasien dan produk yang sama, yang belum dipakai.">{(c) => (
            <FormSelect {...c} name="line" required={cause === "billed_unlinked"} value={line} onChange={(e) => setLine(e.target.value)}>
              <option value="">{cause === "partial_unit" ? "Tidak ada" : "Pilih tagihan"}</option>
              {lines.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </FormSelect>
          )}</Field>
        )}
        <Field label="Catatan">{(c) => <input {...c} name="note" required minLength={10} maxLength={500} placeholder="Dari mana Anda tahu, tanpa nama pasien" className={FIELD_INPUT} />}</Field>
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">{cause === "free_or_lost" ? "Minta Persetujuan" : "Simpan Penyelesaian"}</SubmitButton>
      </form>
    </Disclosure>
  );
}
