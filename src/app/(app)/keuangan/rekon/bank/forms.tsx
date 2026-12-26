"use client";
// Saldo Bank forms (P13): Isi Saldo and Tutup Rekening per account, Tambah Rekening.
import { Landmark, PencilLine, X } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { Field } from "../../../../../components/ui/field";
import { FormInput } from "../../../../../components/ui/form-input";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../../kasir/confirm";
import { accountAction, balanceAction, type BankState, closeAction } from "./actions";

export function AccountSheet({ ctx, first }: { ctx: RenderedContext; first: boolean }) {
  const [s, act] = useActionState<BankState, FormData>(accountAction, {});
  const v = s.values ?? {};
  return (
    <FormSheet label="Tambah Rekening" note="Rekening milik klinik. Cukup nama dan 4 angka terakhir, jangan nomor lengkap." icon={<Landmark aria-hidden="true" />} prominent={first} answer={s}>{(key) => (
      <form action={act} key={`a${s.n ?? 0}`} aria-label="Tambah rekening bank" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <Field label="Nama rekening">{(c) => <input {...c} name="name" maxLength={60} defaultValue={v.name ?? ""} required placeholder="Contoh: BCA Operasional" className={FIELD_INPUT} />}</Field>
        <Field label="4 angka terakhir">{(c) => <input {...c} name="last4" inputMode="numeric" maxLength={4} defaultValue={v.last4 ?? ""} required placeholder="Contoh: 1234" className={FIELD_INPUT} />}</Field>
        <FormNotice answer={s} />
        <SheetButtons save="Simpan Rekening" />
      </form>
    )}</FormSheet>
  );
}

export function BalanceSheet({ ctx, account, name, month, monthName, again }: { ctx: RenderedContext; account: string; name: string; month: string; monthName: string; again: boolean }) {
  const [s, act] = useActionState<BankState, FormData>(balanceAction, {});
  const v = s.values ?? {};
  return (
    <FormSheet label={`Saldo ${name}`} button={again ? "Ubah Saldo" : "Isi Saldo"} buttonLabel={`${again ? "Ubah" : "Isi"} saldo ${name} ${monthName}`} icon={<PencilLine aria-hidden="true" />} note={`Saldo akhir ${monthName} seperti tertulis di rekening koran.`} answer={s}>{(key) => (
      <form action={act} key={`b${s.n ?? 0}`} aria-label={`Saldo ${name}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="account" value={account} /><input type="hidden" name="month" value={month} />
        <Field label="Saldo akhir bulan (Rp)" error={s.fields?.balance}>{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="balance" defaultValue={v.balance ?? ""} required placeholder="Contoh: 125.000.000" />}</Field>
        <Field label="Alasan perubahan" optional={!again} help={again ? "Saldo lama tetap tersimpan." : undefined} error={s.fields?.note}>{(c) => <input {...c} name="note" maxLength={300} defaultValue={v.note ?? ""} required={again} placeholder="Contoh: salah ketik" className={FIELD_INPUT} />}</Field>
        <FormNotice answer={s} />
        <SheetButtons save="Simpan Saldo" />
      </form>
    )}</FormSheet>
  );
}

export function CloseAccount({ ctx, account, name }: { ctx: RenderedContext; account: string; name: string }) {
  const [s, act, pending] = useActionState<BankState, FormData>(closeAction, {});
  const [key] = useState(() => crypto.randomUUID());
  return (
    <FormSheet label="Tutup Rekening" button="Tutup Rekening" buttonLabel={`Tutup rekening ${name}`} icon={<X aria-hidden="true" />} note={`${name} tidak ditanyakan lagi untuk bulan setelah ini.`} answer={s}>{() => (
      <form action={act} aria-label={`Tutup rekening ${name}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key} /><input type="hidden" name="account" value={account} />
        <FormNotice answer={s} />
        <ConfirmSubmit label="Tutup Rekening" pending={pending} ask={`Tutup rekening ${name}? Rekening yang ditutup tidak dapat dibuka lagi.`} />
      </form>
    )}</FormSheet>
  );
}
