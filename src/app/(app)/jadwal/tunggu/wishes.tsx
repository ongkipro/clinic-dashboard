"use client";
// What a patient of Daftar Tunggu asked for (FF-7): days, part of the day, person. Nothing chosen means every place will do. Several boxes of one name are posted.
import { Field } from "../../../../components/ui/field";
import { FormSelect } from "../../../../components/ui/form-select";
import { DAYS, PARTS } from "../daftar/model";
import { CHOICE } from "../labels";

export type Wish = { days: number[] | null; parts: string[] | null; staffId: string | null };

export function Wishes({ value, performers }: { value?: Wish; performers: { id: string; name: string }[] }) {
  return (
    <div className="grid min-w-0 gap-3">
      <input type="hidden" name="wishes" value="1" />
      <fieldset className="m-0 grid min-w-0 gap-1.5 border-0 p-0">
        <legend className="mb-1.5 p-0 text-sm font-medium">Hari yang bisa</legend>
        <div className="flex min-w-0 flex-wrap gap-2">
          {DAYS.map((d) => <label key={d.id} className={CHOICE}><input type="checkbox" name="day" value={d.id} defaultChecked={value?.days?.includes(d.id)} className="size-4 shrink-0 accent-primary" />{d.short}</label>)}
        </div>
      </fieldset>
      <fieldset className="m-0 grid min-w-0 gap-1.5 border-0 p-0">
        <legend className="mb-1.5 p-0 text-sm font-medium">Waktu yang bisa</legend>
        <div className="flex min-w-0 flex-wrap gap-2">
          {PARTS.map((x) => <label key={x.id} className={CHOICE}><input type="checkbox" name="part" value={x.id} defaultChecked={value?.parts?.includes(x.id)} className="size-4 shrink-0 accent-primary" />{x.label}</label>)}
        </div>
      </fieldset>
      {performers.length > 0 && (
        <Field label="Petugas">
          {(c) => (
            <FormSelect {...c} name="wishStaff" defaultValue={value?.staffId ?? ""}>
              <option value="">Siapa saja</option>
              {performers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormSelect>
          )}
        </Field>
      )}
      <p className="m-0 text-xs text-muted-foreground">Kosongkan bila semua hari dan jam bisa. Slot kosong hanya ditawarkan bila cocok.</p>
    </div>
  );
}
