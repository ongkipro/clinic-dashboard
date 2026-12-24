// The A4 print layout with sample data (synthetic). Printing the gallery prints only this document.
import { PrintButton } from "@/components/print/print-button";
import { PrintDocument } from "@/components/print/print-document";

const ROWS = [
  ["Serum Vitamin C 20 ml", "SRM-2026-01", "30 Nov 2026", 4],
  ["Krim Tabir Surya SPF 50", "SPF-2026-07", "15 Des 2026", 12],
  ["Masker Enzim Pepaya", "MSK-2026-03", "20 Des 2026", 7],
] as const;

export function PrintSample() {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-labelledby="Cetak A4">
      <h2 id="Cetak A4" className="m-0 text-[1.18rem] font-semibold">Cetak A4</h2>
      <PrintButton />
      <PrintDocument
        clinic="Klinik Estetika Sintetis"
        branch="Cabang Kemang"
        address="Jl. Contoh Raya No. 12, Jakarta Selatan 12730"
        title="Berita Acara Pemusnahan"
        reason="Lewat tanggal kedaluwarsa, dipisahkan dari stok sejak 21 Des 2026."
        signatures={[{ role: "Apoteker", name: "Sari Sintetis" }, { role: "Saksi" }, { role: "Penanggung Jawab Klinik" }]}
        printedBy="Sari Sintetis (Apoteker)"
        printedAt="23 Des 2026 10.00 WIB"
      >
        <table>
          <thead>
            <tr><th>Item</th><th>Batch</th><th>Kedaluwarsa</th><th data-number>Jumlah</th></tr>
          </thead>
          <tbody>
            {ROWS.map(([item, batch, expiry, n]) => (
              <tr key={batch}><td>{item}</td><td>{batch}</td><td>{expiry}</td><td data-number>{n}</td></tr>
            ))}
          </tbody>
        </table>
      </PrintDocument>
    </section>
  );
}
