// Pembelian ▸ Pemasok (UX-52, 19:141): the supplier master with contact and payment terms; purchasing, admin pusat and
// owner add or edit (T-066 writers). Detail per supplier with its receipts and returns.
import { Plus } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { formatPhone } from "../../../../lib/phone";
import { loadSuppliers } from "../data";
import { branchQ, Main, NotOkState, siblings, wideRole } from "../frame";
import { canSee, matches } from "../labels";

export const metadata: Metadata = { title: "Pemasok · Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadSuppliers(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Pemasok" page="/pembelian/pemasok" who="pemasok" />;
  if (!canSee(d.p.role, "pemasok")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Pemasok" page="/pembelian/pemasok" who="pemasok" />;
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const rows = d.suppliers.filter((s) => matches(cari, s.name, s.contact_name));
  const bq = branchQ(d.p.role, d.branch.id);
  return (
    <ListPage noun="pemasok" as="section" title="Pemasok" subtitle="Perusahaan tempat klinik membeli barang dan bahan." {...siblings(d.p.role, "pemasok", bq)}
      primaryAction={d.p.can_supplier ? { label: "Tambah Pemasok", href: `/pembelian/pemasok/baru${bq}`, icon: <Plus /> } : undefined}
      search={{ name: "cari", label: "Cari pemasok atau kontak", value: cari || undefined, action: "/pembelian/pemasok", keep: wideRole(d.p.role) ? { cabang: d.branch.id } : undefined }}
      state={d.suppliers.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: "Belum ada pemasok." }
        : rows.length === 0 ? { kind: "filtered-empty", message: `Tidak ada pemasok yang cocok dengan "${cari}".`, clearHref: `/pembelian/pemasok${bq}` } : { kind: "rows" }}>
      <DataTable caption="Daftar pemasok" from="40em" rows={rows} rowKey={(s) => s.id} columns={[
        { id: "nama", label: "Nama", cell: (s) => <ItemCell href={`/pembelian/pemasok/${s.id}`} name={s.name} /> },
        { id: "syarat", label: "Syarat bayar", cell: (s) => `${s.payment_terms_days} hari` },
        { id: "kontak", label: "Kontak", cell: (s) => s.contact_name ?? "Belum diisi", off: (s) => !s.contact_name },
        { id: "telepon", label: "Telepon", cell: (s) => (s.phone ? <span className="whitespace-nowrap">{formatPhone(s.phone)}</span> : "Belum diisi"), off: (s) => !s.phone },
        { id: "status", label: "Status", cell: (s) => <StatusBadge tone={s.active ? "success" : "locked"}>{s.active ? "Aktif" : "Nonaktif"}</StatusBadge> },
      ]} />
    </ListPage>
  );
}

export default function PemasokPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
