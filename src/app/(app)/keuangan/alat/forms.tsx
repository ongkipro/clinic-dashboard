"use client";
import { PencilLine } from "lucide-react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { DevicePrice } from "../../../../modules/safety/device-life";
import { useTyped } from "../../keluhan/typed";
import { MONTH_DAYS } from "../biaya-rutin/labels";
import type { GoodsState } from "../../stok/run";
import { priceAction } from "./actions";

export function PriceSheet({ ctx, d }: { ctx: RenderedContext; d: DevicePrice }) {
  const { s, act, typed } = useTyped<GoodsState>(priceAction);
  const of = (n: number | null) => (n === null ? "" : String(n));
  return (
    <FormSheet label="Harga dan Cicilan" buttonLabel={`Ubah harga dan cicilan ${d.label}`} button={d.set_at ? "Ubah" : "Isi"} icon={<PencilLine aria-hidden="true" />} answer={s} note={`${d.label}, ${d.branch}`}>{(key, fresh) => (
      <form action={act} aria-label={`Harga dan cicilan ${d.label}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="device" value={d.id} />
        <Field label="Harga beli (Rp)" optional error={s.fields?.price}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="price" defaultValue={typed("price", of(d.price))} placeholder="Contoh: 350.000.000" />}</Field>
        <Field label="Cicilan per bulan (Rp)" optional help="Kosongkan bila sudah lunas." error={s.fields?.installment}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="installment" defaultValue={typed("installment", of(d.installment))} placeholder="Contoh: 12.500.000" />}</Field>
        <Field label="Jatuh tempo tanggal" optional error={s.fields?.installment_day}>{(c) => <FormSelect {...c} name="installment_day" defaultValue={typed("installment_day", of(d.installment_day))} options={[{ value: "", label: "Belum dipilih" }, ...MONTH_DAYS]} />}</Field>
        <Field label="Cicilan terakhir" optional error={s.fields?.installment_until}>{(c) => <FormDatePicker {...c} name="installment_until" defaultValue={typed("installment_until", d.installment_until ?? "")} />}</Field>
        {fresh && <FormNotice answer={s} />}<SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
