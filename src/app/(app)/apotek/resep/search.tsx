"use client";
// Cari pasien on Resep Berlanjut (PR-76, HYG-AUDIT-106): a Server Action form, so the name never enters the address.
import { Search } from "lucide-react";
import { useActionState, useId } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { FIELD_INPUT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { RefusalAlert } from "../../../../components/ui/refusal-alert";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type PickupSearchState, searchPickupsAction } from "../rx-actions";
import { PickupLine } from "./row";

export function PickupSearch({ ctx }: { ctx: RenderedContext }) {
  const [s, act, pending] = useActionState<PickupSearchState, FormData>(searchPickupsAction, {});
  const id = useId();
  return (
    <div className="grid min-w-0 flex-[1_1_100%] gap-3">
      <form action={act} aria-label="Cari pasien" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={id} className={FIELD_LABEL}>Cari pasien (nama atau No. RM)</label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <input id={id} type="search" name="q" defaultValue={s.q ?? ""} maxLength={80} autoComplete="off" placeholder="Nama atau No. RM" className={`${FIELD_INPUT} max-w-[26rem] flex-[1_1_12rem]`} />
          <Button type="submit" variant="outline" aria-disabled={pending}><Search aria-hidden="true" /> {pending ? "Mencari…" : "Cari"}</Button>
        </div>
      </form>
      <RefusalAlert state={s} />
      {s.rows?.length === 0 && <p role="status" className="m-0 text-sm text-muted-foreground">Tidak ada resep berlanjut untuk pasien ini. Resepnya sudah habis, lewat masa berlaku, atau tidak boleh diulang.</p>}
      {!!s.rows?.length && <RowList label="Hasil pencarian">{s.rows.map((x) => <PickupLine key={x.item_id} x={x} />)}</RowList>}
    </div>
  );
}
