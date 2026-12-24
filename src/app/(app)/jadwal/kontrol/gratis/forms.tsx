"use client";
// Planning a free control and giving it another day. The advised days stand beside the field; none is filled in.
import { Field } from "../../../../../components/ui/field";
import { FormDatePicker } from "../../../../../components/ui/form-date";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { PaperSheet } from "../../../pelimpahan/forms";
import { moveAction, planAction } from "./actions";

type Common = { ctx: RenderedContext; name: string; today: string; until: string; days: number };
export function PlanForm({ ctx, line, name, left, today, until, days, suggested }: Common & { line: string; left: number; suggested: string[] }) {
  return (
    <PaperSheet ctx={ctx} action={planAction} label="Jadwalkan Kontrol" name={`Jadwalkan kontrol ${name}`} save="Jadwalkan Kontrol" note={`Sisa ${left} kontrol gratis. Kontrol berlaku sampai ${days} hari setelah tanggalnya, satu kali pakai.`} hidden={{ line }}>{(typed) => (
      <Field label="Tanggal kontrol" help={suggested.length ? `Saran dokter penanggung jawab: ${suggested.join(" atau ")}.` : undefined}>{(c) => <FormDatePicker {...c} name="date" required min={today} max={until} defaultValue={typed("date")} />}</Field>
    )}</PaperSheet>
  );
}
export function MoveForm({ ctx, id, name, today, until, days }: Common & { id: string }) {
  return (
    <PaperSheet ctx={ctx} action={moveAction} label="Ganti Tanggal" name={`Ganti tanggal kontrol ${name}`} save="Ganti Tanggal" note={`Tanggal baru mendapat ${days} hari masa berlaku lagi. Tanggal lama tetap tersimpan di riwayat.`} hidden={{ control: id }}>{(typed) => (
      <Field label="Tanggal baru">{(c) => <FormDatePicker {...c} name="date" required min={today} max={until} defaultValue={typed("date")} />}</Field>
    )}</PaperSheet>
  );
}
