"use client";
// Piutang list with client-side patient search (row 8) and conditional collector column (row 7). Searches the rows of the active
// filter on the page without sending requests or placing names in the URL. Hidden for roles that see masked patient names (auditor).
import Link from "next/link";
import { useId, useState } from "react";
import type { DataColumn } from "../../../components/templates/data-table";
import { PersonCell } from "../../../components/templates/person";
import { TableOrRows } from "../../../components/templates/rows";
import { Row } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { SearchInput } from "../../../components/ui/search-input";
import { EmptyState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { ReceivableRow } from "../../../modules/cashier/receivables/receivables";
import { isPatient } from "../kasir/find-patient";
import { rp } from "../kasir/labels";
import { nameParts } from "../kasir/tutup/labels";
import { RECEIVABLE_STATE } from "./refund-model";

export type ReceivableItem = ReceivableRow & { made: string };

export function filterReceivables(rows: ReceivableItem[], query: string): ReceivableItem[] {
  const typed = query.trim();
  return typed ? rows.filter((r) => isPatient(typed, `${r.patient?.name ?? "Pasien"} ${r.patient?.mrn ?? ""}`)) : rows;
}

const noWrap = (v: string) => <span className="whitespace-nowrap">{v}</span>;

export function ReceivableList({ list, rows, settled, writer, searchable, filtered = false }: {
  list: { label: string; count: number };
  rows: ReceivableItem[];
  settled: boolean;
  writer: boolean;
  searchable: boolean;
  filtered?: boolean;
}) {
  const [q, setQ] = useState("");
  const id = useId();
  const typed = searchable ? q.trim() : "";
  const left = searchable ? filterReceivables(rows, q) : rows;
  const hasCollector = !settled && left.some((r) => Boolean(r.collector));
  const badge = (r: ReceivableItem) => <StatusBadge tone={RECEIVABLE_STATE[r.state][1]}>{RECEIVABLE_STATE[r.state][0]}</StatusBadge>;

  const columns: [DataColumn<ReceivableItem>, ...DataColumn<ReceivableItem>[]] = [
    {
      id: "pasien",
      label: "Pasien",
      cell: (r) => <PersonCell name={r.patient?.name ?? "Pasien"} detail={r.patient && <span className="whitespace-nowrap">{r.patient.mrn}</span>} href={`/piutang/${r.id}`} />,
    },
    ...(settled
      ? [
          { id: "dibuat", label: "Dibuat", cell: (r: ReceivableItem) => noWrap(r.made) },
          { id: "total", label: "Total", numeric: true, cell: (r: ReceivableItem) => noWrap(rp(r.amount)) },
          { id: "status", label: "Status", cell: badge },
        ]
      : [
          { id: "umur", label: "Umur", numeric: true, cell: (r: ReceivableItem) => noWrap(`${r.age_days} hari`) },
          ...(hasCollector
            ? [{ id: "penagih", label: "Yang menagih", cell: (r: ReceivableItem) => (r.collector ? nameParts(r.collector)[0] : "-"), off: (r: ReceivableItem) => !r.collector }]
            : []),
          { id: "sisa", label: "Sisa", numeric: true, cell: (r: ReceivableItem) => <span className="whitespace-nowrap font-medium">{rp(r.open)}</span> },
          ...(writer
            ? [{
                id: "aksi",
                label: "Aksi",
                numeric: true,
                cell: (r: ReceivableItem) => (
                  <Link href={`/piutang/${r.id}`} prefetch={false} aria-label={`Terima Pembayaran ${r.patient?.name ?? "Pasien"}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>
                    <span>Terima<span className="@min-[28rem]:@max-[42rem]:hidden"> Pembayaran</span></span>
                  </Link>
                ),
              }]
            : []),
        ]),
  ];

  return (
    <div data-rows="" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {searchable && (
        <>
          <div role="search" className="w-full min-w-0 min-[700px]:max-w-96 beside:mx-4 beside:mt-3 beside:w-auto beside:max-w-none">
            <label htmlFor={id} className="sr-only">Cari nama atau No. RM</label>
            <SearchInput id={id} autoComplete="off" value={q} placeholder="Nama atau No. RM" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} />
          </div>
          <p role="status" className={typed ? "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere] beside:mx-4" : "sr-only"}>
            {typed && left.length > 0 ? `${left.length} piutang cocok dengan "${typed}".` : ""}
          </p>
        </>
      )}
      {left.length === 0 ? (
        <div className="beside:mx-4">
          <EmptyState message={filtered ? `Tidak ada "${typed}" di daftar ini. Coba filter Semua.` : `Tidak ada "${typed}" di daftar ini.`} />
        </div>
      ) : (
        <TableOrRows
          label={list.label}
          from="40em"
          rows={left}
          rowKey={(r) => r.id}
          columns={columns}
          row={(r) => (
            <Row
              key={r.id}
              href={`/piutang/${r.id}`}
              title={r.patient?.name ?? "Pasien"}
              badge={settled ? badge(r) : undefined}
              trailing={<span className="text-sm font-medium tabular-nums">{rp(settled ? r.amount : r.open)}</span>}
              subtitle={[r.patient?.mrn, ...(settled ? [`Dibuat ${r.made}`] : [`${r.age_days} hari`, r.collector ? `Penagih ${nameParts(r.collector)[0]}` : ""])].filter(Boolean).join(" · ")}
            />
          )}
        />
      )}
    </div>
  );
}
