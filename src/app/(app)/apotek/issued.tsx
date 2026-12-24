// Dikeluarkan hari ini (N08): what left for the treatment rooms today, so the pharmacist can check an issue after its row has gone.
import { DataTable } from "../../../components/templates/data-table";
import { PersonCell } from "../../../components/templates/person";
import type { IssuedToday as Row } from "../../../modules/inventory/materials/issued";
import { Section } from "../pemeriksaan/section";
import { amount } from "../ruang/sisa/labels";

const time = (iso: string) => new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso));

export function IssuedToday({ rows }: { rows: Row[] }) {
  if (rows.length === 0) return null;
  return (
    <Section id="dikeluarkan" title={`Dikeluarkan hari ini (${rows.length})`} description="Bahan yang sudah berpindah ke depot ruang.">
      <DataTable caption="Dikeluarkan hari ini" rows={rows} rowKey={(r) => r.id} columns={[
        { id: "pasien", label: "Pasien", cell: (r) => <PersonCell name={r.patient} detail={time(r.at)} /> },
        { id: "bahan", label: "Bahan dan batch", cell: (r) => (
          <ul className="m-0 grid list-none gap-0.5 p-0">
            {r.lines.map((l, i) => <li key={i} className="[overflow-wrap:anywhere]">{`${l.name} ${amount(Number(l.quantity), l.unit)}, batch ${l.batch_no}`}</li>)}
          </ul>
        ) },
        { id: "depot", label: "Dari dan ke", cell: (r) => `${r.from} ke ${r.to}` },
        { id: "oleh", label: "Oleh", cell: (r) => r.by ?? "Tidak diketahui", off: (r) => !r.by },
      ]} />
    </Section>
  );
}
