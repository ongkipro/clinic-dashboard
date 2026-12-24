// The etiket on paper: one small sticker (76 mm), shown in print only. White for a medicine to swallow, "OBAT LUAR" for external use (the blue
// label). What the responsible pharmacist wants on it besides this is an open question (FUTURE-CHANGES, etiket).
import type { DispensingDetail } from "../../../modules/pharmacy/pharmacy";
import { amount } from "../ruang/sisa/labels";
import type { LabelHead } from "./data";
import { date, rxNumber, STORE_LABEL } from "./labels";

export function LabelPrint({ d, head }: { d: DispensingDetail; head: LabelHead }) {
  const batches = (d.state === "handed" ? d.batches : d.suggestion) ?? [];
  const expiry = d.compounding ? `Pakai sebelum ${date(d.compounding.use_by)}` : batches.length ? `Kedaluwarsa ${[...new Set(batches.map((b) => date(b.expiry)))].join(", ")}` : null;
  return (
    <section aria-label="Etiket cetak" className="hidden w-full max-w-[70mm] gap-1 text-[9pt] leading-tight text-black print:grid">
      <p className="m-0 border-b border-black pb-1 text-center"><strong className="block text-[10pt]">{head.clinic}</strong>{[head.branch, head.address].filter(Boolean).join(", ")}<br />{`Apoteker: ${head.pharmacist}`}</p>
      <p className="m-0 flex justify-between gap-2"><span>{`No. ${rxNumber(d.prescription?.id ?? d.id)}`}</span><span>{date(d.handed_at ?? d.prepared_at ?? d.queued_at)}</span></p>
      <p className="m-0"><strong>{d.patient.name}</strong>{d.birth_date && `, lahir ${date(d.birth_date)}`}</p>
      <p className="m-0">{`${d.item.name}, ${amount(Number(d.quantity), d.item.unit)}`}</p>
      {d.prescription && <p className="m-0 text-[11pt] font-bold">{d.prescription.signa}</p>}
      {d.external_use && <p className="m-0 border border-black py-0.5 text-center font-bold">OBAT LUAR, TIDAK UNTUK DIMINUM</p>}
      {(expiry || d.compounding) && <p className="m-0">{[expiry, d.compounding && STORE_LABEL[d.compounding.storage]].filter(Boolean).join(". ")}</p>}
    </section>
  );
}
