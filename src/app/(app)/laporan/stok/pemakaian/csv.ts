// The CSV of Pemakaian Bahan (GF-4): the rows of the page, quantities with a decimal point, money in whole rupiah.
import { difference, type UsageReport } from "../../../../../modules/inventory/usage";
import { csvCell } from "../../_components/export";

export function usageCsv(r: UsageReport, from: string, to: string): string {
  const line = (cells: (string | number | null)[]) => cells.map((c) => csvCell(c === null ? "" : String(c))).join(",");
  return `\ufeff${[
    line(["Pemakaian Bahan", `${from} s.d. ${to}`]), "",
    line(["Tindakan", "Bahan", "Satuan", "Dilakukan", "Menurut resep", "Terpakai", "Selisih", "Terbuang", "Perkiraan", ...(r.money ? ["Nilai (Rp)"] : [])]),
    ...r.rows.map((x) => line([x.service ?? "Tanpa tindakan", x.item, x.unit, x.times, x.standard, x.used + x.estimated, difference(x), x.wasted, x.bulk ? "ya" : "tidak", ...(r.money ? [x.value] : [])])),
    ...(r.bare.length > 0 ? ["", line(["Tindakan tanpa resep bahan", "Dilakukan"]), ...r.bare.map((b) => line([b.service, b.times]))] : []),
  ].join("\r\n")}\r\n`;
}
