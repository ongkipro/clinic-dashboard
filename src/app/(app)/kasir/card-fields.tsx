"use client";
// Jenis kartu and, for a credit card only, Cicilan kartu (q-market-3): one pair for the bill, DP, Isi Saldo and piutang. None is preselected.
import { useId } from "react";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_HINT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { INSTALMENT_MONTHS, PAYLATER_PROVIDERS } from "../../../modules/cashier/kasir/tender";
import { MachineField } from "./machines";

const cell = "grid min-w-0 content-start gap-1.5";
/** prefix: "" or "d:<n>:" (the tender sheet's rows). The form keeps the choice, so a refusal does not empty it. machine: false where the payment already stands (Salah Metode). */
export function CardFields({ prefix = "", value: d, onChange, machine = true }: { machine?: boolean; prefix?: string; value: Record<string, string>; onChange: (d: Record<string, string>) => void }) {
  const id = useId();
  const set = (p: Record<string, string>) => onChange({ ...d, ...p });
  return (
    <>
      {machine && <MachineField kind="edc" name={`${prefix}machine`} value={d.machine ?? ""} onChange={(v, m) => set({ machine: v, ...(m?.bank ? { bank: m.bank } : {}) })} />}
      <div className={cell}>
        <span id={`${id}-t`} className={FIELD_LABEL}>Jenis kartu</span>
        <FormSegmented name={`${prefix}card_type`} allowEmpty value={d.card_type ?? ""} onValueChange={(v) => set({ card_type: v, instalment_months: v === "Kredit" ? d.instalment_months || "penuh" : "" })} aria-labelledby={`${id}-t`}
          options={[{ value: "Debit", label: "Debit" }, { value: "Kredit", label: "Kredit" }]} />
      </div>
      {d.card_type === "Kredit" && (
        <div className={cell}>
          <span id={`${id}-c`} className={FIELD_LABEL}>Cicilan kartu (bulan)</span>
          <FormSegmented name={`${prefix}instalment_months`} value={d.instalment_months || "penuh"} onValueChange={(v) => set({ instalment_months: v })} aria-labelledby={`${id}-c`} aria-describedby={`${id}-h`}
            options={[{ value: "penuh", label: "Tidak" }, ...INSTALMENT_MONTHS.map((m) => ({ value: m, label: m }))]} />
          <p id={`${id}-h`} className={FIELD_HINT}>Pilih hanya bila cicilannya diatur di mesin EDC. Cicilan yang diurus pasien sendiri ke bank tidak dicatat.</p>
        </div>
      )}
    </>
  );
}

type Kept = (field: string) => { value: string; onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => void };
/** QRIS and paylater of the small forms (Isi Saldo, piutang): the reference that pays once and, for a paylater, its provider. */
export function ReferenceFields({ method, kept, errors = {} }: { method: string; kept: Kept; errors?: Record<string, string> }) {
  if (method === "qris_manual") {
    return (
      <>
      <MachineField kind="qris" value={kept("machine").value} onChange={(v) => kept("machine").onChange({ target: { value: v } } as React.ChangeEvent<HTMLSelectElement>)} />
      <Field label="Nomor referensi QRIS" help="RRN atau ID transaksi dari aplikasi bank/e-wallet, setelah dana masuk." error={errors.reference}>
        {(c) => <FormInput {...c} lock="uppercaseCode" name="reference" {...kept("reference")} required minLength={6} maxLength={60} placeholder="Contoh: 412345678901" />}
      </Field>
      </>
    );
  }
  if (method !== "paylater") return null;
  return (
    <>
      <Field label="Penyedia" error={errors.provider}>
        {(c) => (
          <FormSelect {...c} name="provider" {...kept("provider")} required>
            <option value="">Pilih penyedia</option>
            {PAYLATER_PROVIDERS.map((x) => <option key={x} value={x}>{x}</option>)}
          </FormSelect>
        )}
      </Field>
      <Field label="Nomor referensi" help="Dari aplikasi atau mesin penyedia, setelah statusnya berhasil." error={errors.reference}>
        {(c) => <FormInput {...c} lock="uppercaseCode" name="reference" {...kept("reference")} required minLength={4} maxLength={60} placeholder="Contoh: KRD-20261224-0012" />}
      </Field>
    </>
  );
}
