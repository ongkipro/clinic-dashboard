"use client";
// Tagihan Terbuka with its search (AU-money-24). The list is complete on the page, so the search only leaves the rows that match: nothing is sent and no
// name reaches the address.
import { Search } from "lucide-react";
import { useId, useState } from "react";
import { DataTable } from "../../../../components/templates/data-table";
import { FormInput } from "../../../../components/ui/form-input";
import { EmptyState } from "../../../../components/ui/states";
import { isPatient } from "../find-patient";
import { openColumns, type OpenRow } from "../invoice-table";

export function OpenBills({ rows, pays, tz }: { rows: OpenRow[]; pays: boolean; tz: string }) {
  const [q, setQ] = useState("");
  const id = useId();
  const typed = q.trim();
  const left = typed ? rows.filter((r) => isPatient(typed, `${r.patient?.name ?? "Penjualan langsung"} ${r.patient?.mrn ?? ""} ${r.number ?? ""} ${r.sold}`)) : rows;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div role="search" className="relative w-full min-w-0 min-[700px]:max-w-96">
        <label htmlFor={id} className="sr-only">Cari di tagihan terbuka</label>
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <FormInput id={id} type="search" autoComplete="off" value={q} placeholder="Nama, No. RM, nomor tagihan, atau Paket" className="pl-9" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} />
      </div>
      <p role="status" className={typed ? "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]" : "sr-only"}>{typed && left.length > 0 ? `${left.length} tagihan cocok dengan "${typed}".` : ""}</p>
      {left.length === 0 ? <EmptyState message={`Tidak ada "${typed}" di tagihan terbuka.`} /> : <DataTable caption="Tagihan terbuka" from="40em" rows={left} rowKey={(r) => r.id} columns={openColumns(pays, tz)} />}
    </div>
  );
}
