"use client";
// Surat Penarikan (P14, 0330): class, number, date and deadline of the letter, and when the goods went back. All optional; each save is a new entry, the newest counts.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import type { RecallLetter, RecallReach } from "../../../../modules/inventory/recall";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { holdAction, recallLetterAction, type StockFormState } from "../actions";
import { stay } from "../../pembelian/form-parts";
import { ReachNote } from "./reach";

export function LetterFields({ value, typed, today }: { value?: RecallLetter | null; typed?: Record<string, string>; today: string }) {
  const at = (k: "class" | "letter_no" | "letter_date" | "return_by") => typed?.[k] ?? value?.[k] ?? "";
  return (
    <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2">
      <Field label="Kelas penarikan" optional help="Tertulis di surat BPOM atau pabrik. Kelas I paling berbahaya.">{(c) => (
        <FormSelect {...c} name="class" defaultValue={at("class")}>
          <option value="">Tidak disebut</option><option value="I">Kelas I</option><option value="II">Kelas II</option><option value="III">Kelas III</option>
        </FormSelect>
      )}</Field>
      <Field label="Nomor surat" optional>{(c) => <FormInput {...c} name="letter_no" lock="none" maxLength={80} defaultValue={at("letter_no")} placeholder="Nomor di surat penarikan" />}</Field>
      <Field label="Tanggal surat" optional>{(c) => <FormDatePicker {...c} name="letter_date" max={today} defaultValue={at("letter_date")} />}</Field>
      <Field label="Dikembalikan paling lambat" optional help="Tanggal yang diminta pemasok atau pabrik.">{(c) => <FormDatePicker {...c} name="return_by" defaultValue={at("return_by")} />}</Field>
    </div>
  );
}

export function LetterForm({ ctx, batch, label, value, today }: { ctx: RenderedContext; batch: string; label: string; value: RecallLetter | null; today: string }) {
  const [s, act] = useActionState<StockFormState, FormData>(recallLetterAction, {});
  return (
    <FormSheet label={value ? "Ubah Surat" : "Catat Surat"} buttonLabel={`${value ? "Ubah" : "Catat"} surat penarikan ${label}`} note={`${label}. Isi yang sudah diketahui, sisanya bisa menyusul.`} answer={s}>{(key, fresh) => (
      <form action={act} key={`w${s.n ?? 0}`} aria-label={`Surat penarikan ${label}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="batch" value={batch} />
        <LetterFields value={value} typed={s.values} today={today} />
        <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2">
          <Field label="Sudah dikembalikan tanggal" optional>{(c) => <FormDatePicker {...c} name="returned_on" max={today} defaultValue={s.values?.returned_on ?? value?.returned_on ?? ""} />}</Field>
          <Field label="Keterangan" optional>{(c) => <FormInput {...c} name="note" lock="none" maxLength={300} defaultValue={s.values?.note ?? value?.note ?? ""} placeholder="Contoh: diambil kurir pemasok" />}</Field>
        </div>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Surat" />
      </form>
    )}</FormSheet>
  );
}

/** Tarik Batch from the list (0558): for a batch that only other branches have, or that an older recall left in use somewhere. */
export function RecallForm({ ctx, batch, label, reach, unit, here, today }: { ctx: RenderedContext; batch: string; label: string; reach: RecallReach; unit: string; here: { branch: string; quantity: number }; today: string }) {
  const [s, act] = useActionState<StockFormState, FormData>(holdAction, {});
  return (
    <FormSheet label="Tarik Batch" buttonLabel={`Tarik batch ${label}`} note={label} answer={s}>{(key, fresh) => (
      <form action={act} onReset={stay} aria-label={`Tarik batch ${label}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="batch" value={batch} /><input type="hidden" name="state" value="recalled" />
        <ReachNote reach={reach} unit={unit} here={here} />
        <Field label="Alasan penarikan">{(c) => <FormInput {...c} name="reason" lock="none" required minLength={3} maxLength={300} placeholder="Contoh: surat penarikan dari pemasok" />}</Field>
        <LetterFields today={today} />
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Tarik Batch" />
      </form>
    )}</FormSheet>
  );
}
