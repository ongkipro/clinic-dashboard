// The paper of a prescription (L6 2.69, P17): what the original holds, the clinic with its phone, the patient with address, age, sex and weight, and per medicine what
// was handed over. Two readers: the pharmacist's copy (Salinan Resep) and the doctor's own print for an apotek (P18). Never a diagnosis.
import { PrintDocument } from "../../../components/print/print-document";
import type { PrescriptionCopy } from "../../../modules/pharmacy/copy";
import { amount, when } from "../ruang/sisa/labels";
import { dayAt } from "../branch-time";
import { date, rxNumber } from "./labels";
import { handedText } from "./rx-model";

const BLANK = "....................";
/** Asked for a child and for medicine to swallow; a cream goes without. */
export const needsWeight = (age: number | null, items: readonly { external_use: boolean; cosmetic?: boolean }[]) => (age !== null && age < 18) || items.some((i) => !i.external_use && !i.cosmetic);
/** What the clinic did not record: named on the screen, written by hand on the paper. */
export const missingOn = (c: PrescriptionCopy): string[] => [
  !c.licence_number && "nomor izin klinik", !c.address && "alamat cabang", !c.phone && "nomor telepon cabang", c.role === "pharmacist" && !c.pharmacist_sipa && "nomor SIPA apoteker", !c.prescriber_sip && "nomor SIP dokter",
  !c.birth_date && "tanggal lahir pasien", !c.patient_address && "alamat pasien", c.weight_kg === null && needsWeight(c.age, c.items) && "berat badan pasien",
].filter((x): x is string => !!x);

export function RxPrint({ c, title, tz }: { c: PrescriptionCopy; title: string; tz: string }) {
  const doctor = c.role === "doctor";
  const handed = !doctor || c.items.some((i) => Number(i.handed_quantity ?? 0) > 0);
  const patient = [`${c.patient.name}${c.patient.mrn ? ` (${c.patient.mrn})` : ""}`, c.birth_date ? `lahir ${date(c.birth_date)}` : `lahir ${BLANK}`, c.age !== null && `${c.age} tahun`, c.sex === "male" ? "laki-laki" : "perempuan"].filter(Boolean).join(", ");
  return (
    <PrintDocument clinic={c.clinic} legal={c.legal} branch={c.branch} address={[c.address ?? BLANK, `Telepon: ${c.phone ?? BLANK}`, `Izin klinik: ${c.licence_number ?? BLANK}`].join(" · ")} title={title}
      signatures={[doctor ? { role: `Dokter, SIP ${c.prescriber_sip ?? BLANK}`, name: c.prescriber ?? undefined } : { role: `Apoteker, SIPA ${c.pharmacist_sipa ?? BLANK}`, name: c.pharmacist }]} printedBy={c.pharmacist} printedAt={when(c.printed_at, tz)}>
      <table>
        <tbody>
          <tr><th scope="row">Nomor resep</th><td>{rxNumber(c.id)}</td></tr>
          <tr><th scope="row">Tanggal resep</th><td>{dayAt(c.signed_at, tz)}</td></tr>
          <tr><th scope="row">Dokter</th><td>{`${c.prescriber ?? BLANK}, SIP ${c.prescriber_sip ?? BLANK}`}</td></tr>
          <tr><th scope="row">Pasien</th><td>{patient}</td></tr>
          <tr><th scope="row">Alamat pasien</th><td>{c.patient_address ?? BLANK}</td></tr>
          {(c.weight_kg !== null || needsWeight(c.age, c.items)) && <tr><th scope="row">Berat badan</th><td>{c.weight_kg !== null ? amount(Number(c.weight_kg), "kg") : `${BLANK} kg`}</td></tr>}
        </tbody>
      </table>
      <table>
        <thead><tr><th scope="col">R/</th><th scope="col">Jumlah</th><th scope="col">Aturan pakai</th>{handed && <th scope="col">Penyerahan</th>}</tr></thead>
        <tbody>
          {c.items.map((i) => (
            <tr key={i.id}><td>{i.item.name}</td><td>{`${amount(Number(i.quantity), i.item.unit)}${i.repeats > 0 ? `, iter ${i.repeats}x` : ""}`}</td><td>{`${i.signa}${i.external_use ? " (obat luar)" : ""}`}</td>
              {handed && <td>{handedText(i, (n) => amount(n, i.item.unit))}</td>}</tr>
          ))}
        </tbody>
      </table>
    </PrintDocument>
  );
}
