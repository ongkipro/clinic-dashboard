// The attended shifts behind uang duduk: one row a shift; a correction of an earlier month stands under its month, with its sign.
import { DataTable } from "../../../../components/templates/data-table";
import type { PayShift } from "../../../../modules/pay/pay";
import { dayLabel, time } from "../../jadwal/labels";
import { rp } from "../../komisi/labels";
import { monthName } from "./labels";

export const shiftText = (x: PayShift, period: string) => (x.for_period === period ? null : `Koreksi ${monthName(x.for_period)}${x.shifts > 0 ? ", ternyata hadir" : x.shifts < 0 ? ", ternyata tidak hadir" : ", nominal berubah"}`);
export function ShiftTable({ shifts, period }: { shifts: PayShift[]; period: string }) {
  return (
    <DataTable caption="Jadwal kerja yang dihadiri" from="40em" rows={shifts} rowKey={(x) => `${x.branch}-${x.starts}`} columns={[
      { id: "tanggal", label: "Tanggal", cell: (x) => dayLabel(x.date) },
      { id: "cabang", label: "Cabang", cell: (x) => x.branch },
      { id: "mulai", label: "Jadwal mulai", cell: (x) => time(new Date(x.starts), x.timezone) },
      { id: "ket", label: "Keterangan", off: (x) => x.for_period === period, cell: (x) => shiftText(x, period) ?? "-" },
      { id: "nilai", label: "Uang duduk", numeric: true, cell: (x) => rp(x.amount), total: rp(shifts.reduce((a, x) => a + x.amount, 0)) },
    ]} />
  );
}
