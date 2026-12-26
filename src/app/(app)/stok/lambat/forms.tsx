"use client";
import { ListChecks } from "lucide-react";
import { useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { SlowAction } from "../../../../modules/inventory/slow";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { useTyped } from "../../keluhan/typed";
import type { GoodsState } from "../run";
import { decideAction } from "./actions";
import { ACTION } from "./labels";

export function DecideSheet({ ctx, batch, title, actions, tomorrow, month }: { ctx: RenderedContext; batch: string; title: string; actions: SlowAction[]; tomorrow: string; month: string }) {
  const { s, act, typed } = useTyped<GoodsState>(decideAction);
  const [what, setWhat] = useState<string>(actions[0]);
  return (
    <FormSheet label="Putuskan" buttonLabel={`Putuskan ${title}`} button="Putuskan" icon={<ListChecks aria-hidden="true" />} answer={s} note={title}>{(key, fresh) => (
      <form action={act} aria-label={`Putuskan ${title}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="batch" value={batch} />
        <Field label="Yang dilakukan" help={ACTION[what as SlowAction]?.help} error={s.fields?.action}>{(c) => <FormSelect {...c} name="action" required value={what} onValueChange={setWhat}>{actions.map((a) => <option key={a} value={a}>{ACTION[a].label}</option>)}</FormSelect>}</Field>
        {!actions.includes("promo") && <p className="m-0 text-xs text-muted-foreground">Usulan promo ke Marketing hanya untuk kosmetik yang nomor izin edarnya sudah diisi di Master Item.</p>}
        <Field label="Lihat lagi mulai" help="Sampai tanggal itu barang ini tidak muncul di daftar." error={s.fields?.until}>{(c) => <FormDatePicker {...c} name="until" min={tomorrow} defaultValue={typed("until", month)} />}</Field>
        <Field label="Catatan" optional error={s.fields?.note}>{(c) => <input {...c} name="note" maxLength={300} defaultValue={typed("note")} placeholder="Contoh: tawarkan di akhir facial" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}<SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
