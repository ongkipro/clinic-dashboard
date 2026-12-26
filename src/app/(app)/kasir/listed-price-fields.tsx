"use client";
// The old price of a list that still hangs in the clinic (P09, rulebook 45): charged as a correction of the price, without an approval, always with a note.
// The values live in the row of IssueForm, so a refusal keeps them.
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSelect } from "../../../components/ui/form-select";
import type { FormerPrice } from "../../../modules/cashier/kasir/listed-price";
import { rp, when } from "./labels";

/** Only what is lower than the price of this row: a price of the booking day may already be lower than today's. */
export const listable = (former: FormerPrice[] | undefined, price: number | null) => (price == null ? [] : (former ?? []).filter((f) => f.price < price));

export function ListedPriceFields({ i, name, options, price, note, onChange, tz }: {
  tz: string;
  i: number; name: string; options: FormerPrice[]; price: string; note: string; onChange: (p: { listed?: string; listedNote?: string }) => void;
}) {
  return (
    <div className="grid min-w-0 basis-full gap-3 min-[700px]:grid-cols-2">
      <Field label="Harga lama di daftar" optional help="Pakai bila daftar harga di klinik masih memuat harga lama. Ini tidak dihitung sebagai diskon.">
        {(c) => (
          <FormSelect {...c} name={`lp:${i}`} aria-label={`Harga lama di daftar untuk ${name}`} value={price} placeholder="Tidak dipakai" onChange={(e) => onChange({ listed: e.target.value })}>
            <option value="">Tidak dipakai</option>
            {options.map((o) => <option key={o.price} value={o.price}>{`${rp(o.price)}, berlaku sampai ${when(o.until, tz)}`}</option>)}
          </FormSelect>
        )}
      </Field>
      {price && (
        <Field label="Di mana harga itu tertulis" help="Owner melihat catatan ini. Ganti daftarnya hari ini juga.">
          {(c) => <FormInput {...c} name={`lnote:${i}`} maxLength={200} aria-label={`Di mana harga lama ${name} tertulis`} value={note} placeholder="Contoh: brosur di meja kasir" onChange={(e) => onChange({ listedNote: e.target.value })} />}
        </Field>
      )}
    </div>
  );
}
