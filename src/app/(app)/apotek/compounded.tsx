// The preparation record of a compounded medicine (P17): when, by whom, what went in, until when it may be used and how it is kept.
import type { Compounding } from "../../../modules/pharmacy/pharmacy";
import { amount, when } from "../ruang/sisa/labels";
import { date, FORM_LABEL, STORE_LABEL } from "./labels";

export function Compounded({ c, unit, tz }: { c: Compounding; unit: string; tz: string }) {
  const rows: [string, string][] = [["Dibuat", `${when(c.at, tz)}${c.by ? `, ${c.by}` : ""}`], ["Jumlah", amount(Number(c.quantity), unit)], ...(c.form ? [["Bentuk sediaan", FORM_LABEL[c.form] ?? c.form] as [string, string]] : []), ["Nomor racikan", c.batch_no], ["Batas pakai", date(c.use_by)],
    ...(c.use_by_reason ? [["Alasan batas pakai", c.use_by_reason] as [string, string]] : []), ["Simpan", STORE_LABEL[c.storage]], ["Diserahkan paling lambat", date(c.hand_by)]];
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <dl className="m-0 grid min-w-0 gap-1">
        {rows.map(([k, v]) => <div key={k} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3"><dt className="text-muted-foreground">{k}</dt><dd className="tabular m-0 font-medium [overflow-wrap:anywhere]">{v}</dd></div>)}
      </dl>
      <ul aria-label="Bahan racikan" className="m-0 grid min-w-0 list-none gap-1 border-t border-border p-0 pt-3">
        {c.ingredients.map((i, n) => <li key={n} className="[overflow-wrap:anywhere]">{`${i.name}: ${amount(Number(i.quantity), i.unit)}${i.batch_no ? `, batch ${i.batch_no}` : ""}`}</li>)}
      </ul>
    </div>
  );
}
