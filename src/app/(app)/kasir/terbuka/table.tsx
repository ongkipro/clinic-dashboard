"use client";
// Tagihan Terbuka with its search (AU-money-24). The search filters the rows on this page: nothing is sent and no name reaches the address.
// When there is more than one page (`more`), it points to Cari Tagihan Lama for bills on other pages.
import Link from "next/link";
import { useId, useState } from "react";
import { DataTable } from "../../../../components/templates/data-table";
import { buttonVariants } from "../../../../components/ui/button";
import { SearchInput } from "../../../../components/ui/search-input";
import { EmptyState } from "../../../../components/ui/states";
import { isPatient } from "../find-patient";
import { openColumns, type OpenRow } from "../invoice-table";

export function OpenBills({ rows, pays, tz, more = null }: { rows: OpenRow[]; pays: boolean; tz: string; more?: string | null }) {
  const [q, setQ] = useState("");
  const id = useId();
  const typed = q.trim();
  const left = typed ? rows.filter((r) => isPatient(typed, `${r.patient?.name ?? "Penjualan langsung"} ${r.patient?.mrn ?? ""} ${r.number ?? ""} ${r.sold}`)) : rows;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div role="search" className="w-full min-w-0 min-[700px]:max-w-96">
        <label htmlFor={id} className="sr-only">Cari di tagihan terbuka</label>
        <SearchInput id={id} autoComplete="off" value={q} placeholder="Nama atau nomor tagihan" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} />
      </div>
      <p role="status" className={typed ? "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]" : "sr-only"}>{typed && left.length > 0 ? `${left.length} tagihan cocok dengan "${typed}"${more ? " di halaman ini" : ""}.` : ""}</p>
      {left.length === 0 ? (
        <EmptyState message={more ? `Tidak ada "${typed}" di halaman ini.` : `Tidak ada "${typed}" di tagihan terbuka.`}>
          {more && <Link href={more} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Cari Tagihan Lama</Link>}
        </EmptyState>
      ) : <DataTable caption="Tagihan terbuka" from="40em" rows={left} rowKey={(r) => r.id} columns={openColumns(pays, tz)} />}
    </div>
  );
}
