"use client";
// Jenis kartu and, for a credit card only, Cicilan kartu (q-market-3): one pair for the bill, DP, Isi Saldo and piutang. None is preselected.
import { useId } from "react";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_HINT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { INSTALMENT_MONTHS } from "../../../modules/cashier/kasir/tender";

const cell = "grid min-w-0 content-start gap-1.5";
/** prefix: "" or "d:<n>:" (the tender sheet's rows). The form keeps the choice, so a refusal does not empty it. */
export function CardFields({ prefix = "", value: d, onChange }: { prefix?: string; value: Record<string, string>; onChange: (d: Record<string, string>) => void }) {
  const id = useId();
  const set = (p: Record<string, string>) => onChange({ ...d, ...p });
  return (
    <>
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
          <p id={`${id}-h`} className={FIELD_HINT}>Pilih lamanya hanya kalau cicilan dipilih di mesin EDC. Cicilan yang diubah pasien sendiri lewat bank tidak perlu dicatat.</p>
        </div>
      )}
    </>
  );
}
