"use client";
// The category of a waste handover and, once chosen, the stored waste of that category it takes away (0227): a ticked entry leaves the list of
// waste that still waits, and its reminder stops.
import { useState } from "react";
import { Field } from "../../../components/ui/field";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_LABEL } from "../../../components/ui/form-styles";
import type { StoredWaste } from "../../../modules/safety/safety";
import { date, grams, WASTE } from "./labels";

export function HandedOver({ category, stored, ticked }: { category: string; stored: StoredWaste[]; ticked?: string[] }) {
  const [cat, setCat] = useState(category);
  const mine = stored.filter((x) => x.category === cat);
  return (
    <>
      <Field label="Kategori">{(c) => (
        <FormSelect {...c} name="waste_category" required value={cat} onValueChange={setCat}>
          <option value="" disabled>Pilih kategori</option>
          {Object.entries(WASTE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </FormSelect>
      )}</Field>
      {mine.length > 0 && (
        <fieldset className="m-0 grid min-w-0 content-start gap-1 border-0 p-0 min-[700px]:col-span-2">
          <legend className={`${FIELD_LABEL} p-0`}>Limbah disimpan yang ikut diserahkan</legend>
          {mine.map((x) => (
            <label key={x.id} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm">
              <input type="checkbox" name="closes" value={x.id} defaultChecked={ticked ? ticked.includes(x.id) : false} className="size-5 shrink-0 accent-primary" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{`${grams(x.grams)}, disimpan ${date(x.stored_on)}, batas ${date(x.store_until)}`}</span>
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}
