"use client";
// Keluarga / Wali list (HYG-NAV-2): the filter runs in the browser over the households already rendered, so a patient's name never goes
// into a URL or a request (as Daftar Pasien posts its query, T-041). One row per patient, the patients of one guardian together.
import { useState } from "react";
import { type DataColumn, DataTable } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { Button } from "../../../../components/ui/button";
import { SECTION_H2 } from "../../../../components/ui/form-styles";
import { FilteredEmptyState } from "../../../../components/ui/states";
import { RELATION } from "../[id]/labels";
import { filterHouseholds, type Household, type Link as GuardianLink } from "./model";

const STEP = 25;
type Row = { h: Household; c: GuardianLink };
// the relation is the guardian's to this patient, never the patient's own role
const relation = (c: GuardianLink) => RELATION[c.relation] ?? c.relation;
const phone = (h: Household) => h.phone ?? "Tanpa nomor HP";

const COLUMNS: [DataColumn<Row>, ...DataColumn<Row>[]] = [
  { id: "wali", label: "Wali", cell: ({ h }) => <PersonCell name={h.guardianName} href={h.guardianPatientId ? `/pasien/${h.guardianPatientId}` : undefined} detail={h.guardianPatientId ? "Juga pasien klinik" : undefined} /> },
  { id: "hp", label: "Nomor HP", off: ({ h }) => !h.phone, cell: ({ h }) => <span className="tabular">{phone(h)}</span> },
  { id: "hubungan", label: "Hubungan", cell: ({ c }) => relation(c) },
  { id: "pasien", label: "Pasien", cell: ({ c }) => <PersonCell name={c.patientName} href={`/pasien/${c.patientId}`} detail={c.patientMrn} /> },
];

export function Households({ all, note }: { all: Household[]; note?: string }) {
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(STEP);
  const rows = filterHouseholds(all, q).flatMap((h) => h.children.map((c) => ({ h, c })));
  const search = (text: string) => { setQ(text); setLimit(STEP); };
  return (
    <div data-slot="list-card" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[1180px]:p-[24px]">
      <div className="grid min-w-0 gap-1">
        <h2 className={SECTION_H2}>Wali dan pasien</h2>
        <p role="status" className="m-0 text-xs tabular-nums text-muted-foreground">{`Menampilkan ${Math.min(limit, rows.length)} dari ${rows.length} pasien yang punya wali. Nomor lengkap ada di profil pasien.`}</p>
      </div>
      <div role="search" className="flex min-w-0 max-[699px]:w-full min-[700px]:w-80 min-[700px]:max-w-full">
        <input type="search" value={q} onChange={(e) => search(e.target.value.slice(0, 60))} aria-label="Cari wali atau pasien" placeholder="Nama wali, pasien, atau No. RM" autoComplete="off"
          className="h-8 max-md:h-[44px] pointer-coarse:h-[44px] w-full min-w-0 rounded-md border border-input bg-background px-[12px] text-ellipsis text-base text-foreground shadow-xs outline-none placeholder:text-muted-foreground hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 md:text-sm" />
      </div>
      {rows.length === 0 ? <FilteredEmptyState message="Tidak ada wali untuk filter ini." onClear={() => search("")} /> : (
        <DataTable caption="Wali dan pasien" columns={COLUMNS} rows={rows.slice(0, limit)} rowKey={({ h, c }) => `${h.key}${c.patientId}`} from="32em" />
      )}
      {rows.length > limit && <div className="grid justify-items-center"><Button type="button" variant="outline" onClick={() => setLimit(limit + STEP)}>Tampilkan lagi</Button></div>}
      {note && <p className="m-0 text-sm text-muted-foreground">{note}</p>}
    </div>
  );
}
