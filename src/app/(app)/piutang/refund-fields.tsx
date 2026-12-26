"use client";
// Fields shared by Ajukan Refund, Batalkan Item and Cairkan Saldo: who caused it, where the money goes, the account it is transferred to.
// Radios and checkboxes use defaultChecked with a state of their own (HYG-AUDIT-96): React resets a form after every action.
import type { ChangeEvent } from "react";
import { FormRow } from "../../../components/templates/form-page";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FIELD_ERROR } from "../../../components/ui/form-styles";
import type { RefundCause } from "../../../modules/cashier/receivables/receivables";
import { CAUSES } from "./refund-model";

export const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
export const choice = "flex min-h-[var(--target)] min-w-0 items-center gap-2.5 rounded-md border border-border px-3 py-2 text-sm font-medium has-checked:border-primary has-checked:bg-tint-select [&_input]:size-4 [&_input]:shrink-0 [&_input]:accent-primary";
type Kept = (field: string, initial?: string) => { value: string; onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => void };

export function CauseField({ value, onChange, error, help = "Penyebabnya menentukan siapa yang memilih cara pengembalian dan apakah biaya konsultasi ditagih." }: {
  value: RefundCause | ""; onChange: (c: RefundCause) => void; error?: string; help?: string;
}) {
  return (
    <FormRow label="Penyebab" help={help}>
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="sr-only">Penyebab</legend>
        {CAUSES.map((c) => (
          <label key={c.value} className={choice}>
            <input type="radio" name="cause" value={c.value} defaultChecked={value === c.value} onChange={() => onChange(c.value)} />
            <span className="grid min-w-0"><span>{c.label}</span><span className="text-xs font-normal text-muted-foreground">{c.note}</span></span>
          </label>
        ))}
        {error && <p className={`${FIELD_ERROR} pl-0`}>{error}</p>}
      </fieldset>
    </FormRow>
  );
}

/** Saldo or uang. Agreement is asked when the clinic or the doctor caused it: then the patient chooses, not the staff. */
export function DestinationField({ value, onChange, cause, agreed, onAgreed, owner, approver, children, error }: {
  value: "balance" | "cash"; onChange: (d: "balance" | "cash") => void; cause: RefundCause | ""; agreed: boolean; onAgreed: (v: boolean) => void;
  owner: boolean; approver: string; children?: React.ReactNode; error?: string;
}) {
  const asked = value === "balance" && (cause === "clinic" || cause === "doctor");
  return (
    <FormRow label="Dikembalikan ke">
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="sr-only">Dikembalikan ke</legend>
        <label className={choice}><input type="radio" name="destination" value="balance" defaultChecked={value === "balance"} onChange={() => onChange("balance")} />Saldo pasien</label>
        {owner ? <p className={hint}>Owner mengembalikan ke saldo. Pengembalian uang diajukan staf lain, lalu Owner menyetujui.</p>
          : <label className={choice}><input type="radio" name="destination" value="cash" defaultChecked={value === "cash"} onChange={() => onChange("cash")} />Uang</label>}
        {asked && <label className={choice}><input type="checkbox" name="agreed" defaultChecked={agreed} onChange={(e) => onAgreed(e.target.checked)} />Pasien setuju ke saldo</label>}
        {asked && <p className={hint}>{owner ? "Tanyakan dulu. Bila pasien minta uang, staf lain yang mengajukan." : "Tanyakan dulu. Bila pasien minta uang, pilih Uang."}</p>}
        {value === "cash" && <p className={hint}>{`Pengembalian uang perlu persetujuan ${approver}. Dibayar paling lambat hari ketujuh.`}</p>}
        {children}
        {error && <p className={`${FIELD_ERROR} pl-0`}>{error}</p>}
      </fieldset>
    </FormRow>
  );
}

/** Where a transfer goes. May stay empty and be asked later; the number is shown only to who transfers and leaves the record once it is paid. */
export function AccountFields({ kept, errors = {} }: { kept: Kept; errors?: Record<string, string> }) {
  return (
    <>
      <Field label="Bank pasien" optional error={errors.acc_bank} help="Isi ketiganya bila uang ditransfer. Atas nama pembayar atau pasien.">
        {(c) => <FormInput {...c} name="acc_bank" {...kept("acc_bank")} maxLength={60} placeholder="Contoh: BCA" autoComplete="off" />}
      </Field>
      <Field label="Nama pemilik rekening" optional error={errors.acc_holder}>
        {(c) => <FormInput {...c} name="acc_holder" {...kept("acc_holder")} maxLength={100} placeholder="Nama sesuai rekening" autoComplete="off" />}
      </Field>
      <Field label="Nomor rekening" optional error={errors.acc_number} help="Nama dan nomor dihapus dari catatan setelah refund dibayar. Yang disimpan hanya bank dan empat angka terakhir.">
        {(c) => <FormInput {...c} lock="digitCode" name="acc_number" {...kept("acc_number")} maxLength={30} placeholder="Contoh: 1234567890" autoComplete="off" className="tabular-nums" />}
      </Field>
    </>
  );
}
