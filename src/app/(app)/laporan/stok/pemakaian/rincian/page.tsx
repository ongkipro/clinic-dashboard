// The treatments behind one row of Pemakaian Bahan (GF-4): when, who did it and what it took. No patient: the question is the recipe.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable } from "../../../../../../components/templates/data-table";
import { ListPage, PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { rupiah } from "../../../../../../modules/approvals/inbox";
import { usageCases } from "../../../../../../modules/inventory/usage";
import { qty, when } from "../../../../stok/labels";
import { address, frame, query, UUID } from "../data";

export const metadata: Metadata = { title: "Rincian Pemakaian Bahan" };
const HEAD = { title: "Rincian Pemakaian", back: { label: "Pemakaian Bahan", href: "/laporan/stok/pemakaian" } };
const nothing = (message: string) => <ListPage as="section" {...HEAD} state={{ kind: "empty", message, action: "Buka Pemakaian Bahan", actionHref: HEAD.back.href }} />;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const item = typeof sp.barang === "string" && UUID.test(sp.barang) ? sp.barang : null, service = typeof sp.layanan === "string" && UUID.test(sp.layanan) ? sp.layanan : null;
  if (!item) return nothing("Belum ada bahan yang dipilih. Pilih satu bahan di Pemakaian Bahan.");
  const d = await frame(query(sp), (db, f) => usageCases(db, f.branch.id, f.from, f.to, service, item));
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "pemakaian bahan", page: "/laporan/stok/pemakaian", role: d.role }} />;
  if (d.kind === "choose") return nothing("Pilih dulu cabangnya di Pemakaian Bahan.");
  if (d.kind === "not-found" || !d.data) return nothing("Bahan ini tidak ada di cabang yang dipilih.");
  const { cases, unit, money, service: name } = d.data;
  return (
    <ListPage as="section" title={d.data.item} subtitle={`${name ?? "Tanpa tindakan"}, periode ${d.label}`} back={{ label: "Pemakaian Bahan", href: address("/laporan/stok/pemakaian", d.keep) }}
      state={cases.length === 0 ? { kind: "empty", message: "Belum ada pemakaian pada periode ini." } : { kind: "rows" }}>
      <DataTable caption="Tindakan yang memakai bahan ini" rows={cases} rowKey={(c) => `${c.at}${c.performer}${c.used}`} columns={[
        { id: "waktu", label: "Waktu", cell: (c) => when(c.at) },
        { id: "petugas", label: "Petugas", cell: (c) => c.performer ?? "Belum tercatat" },
        { id: "resep", label: "Menurut resep", numeric: true, off: (c) => c.standard === null, cell: (c) => (c.standard === null ? "Tidak ada di resep" : qty(c.standard, unit)) },
        { id: "terpakai", label: "Terpakai", numeric: true, cell: (c) => `${qty(c.used + c.estimated, unit)}${c.estimated > 0 ? " (perkiraan)" : ""}` },
        { id: "terbuang", label: "Terbuang", numeric: true, cell: (c) => qty(c.wasted, unit) },
        ...(money ? [{ id: "nilai", label: "Nilai", numeric: true, cell: (c: (typeof cases)[number]) => rupiah(c.value ?? 0) }] : []),
      ]} />
    </ListPage>
  );
}

export default function RincianPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<><PageTitle {...HEAD} /><LoadingList rows={5} /></>}><Body searchParams={searchParams} /></Suspense></main>;
}
