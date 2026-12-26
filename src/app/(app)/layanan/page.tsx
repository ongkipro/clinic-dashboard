// Master Layanan (UX-25, PR-88, T-034): every service's active version by category, with durations
// and online booking; services with a change waiting for review are marked. Owner, Admin Pusat and
// Manager add services; facility heads and pharmacists read.
import type { Metadata } from "next";
import { ClipboardCheck, Plus } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RakKosongScene } from "../../../components/art/scenes";
import type { DataColumn } from "../../../components/templates/data-table";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows } from "../../../components/templates/rows";
import { ListPage, Row } from "../../../components/templates/templates";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { CommercialRow, UnpublishedRow } from "../../../modules/catalog/catalog";
import { CATEGORY_LABEL } from "../../../modules/catalog/service/labels";
import { rupiah, STATE_LABEL } from "../katalog/labels";
import { RefusedPage } from "../katalog/page-parts";
import { loadServices } from "./data";

export const metadata: Metadata = { title: "Master Layanan" };

type Listed = CommercialRow | UnpublishedRow; // `state`: no active version yet
const status = (r: Listed) =>
  "state" in r ? <StatusBadge tone={r.state === "pending_review" ? "warning" : "neutral"}>{STATE_LABEL[r.state] ?? r.state}</StatusBadge>
    : r.pendingReview ? <StatusBadge tone="warning">Menunggu review</StatusBadge> : undefined;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadServices();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <RefusedPage title="Master Layanan" object="Master Layanan" page="/layanan" role={p.role} />;
  const used = [...new Set(p.rows.map((r) => r.category ?? "none"))];
  const cat = typeof q.kategori === "string" && used.includes(q.kategori) ? q.kategori : null;
  // NAV-4 search (audit E2-14): name or code, case-insensitive, server-side; the category filter is kept.
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const hit = (r: { name: string; code: string }) => !cari || `${r.name} ${r.code}`.toLocaleLowerCase("id").includes(cari.toLocaleLowerCase("id"));
  // Services without an active version (they have no category yet) come first: someone still has to finish them.
  const rows: Listed[] = [...(cat ? [] : p.unpublished.filter(hit)), ...p.rows.filter((r) => (!cat || (r.category ?? "none") === cat) && hit(r))];
  const filters = [
    { label: "Semua", href: "/layanan", active: !cat },
    ...used.map((c) => ({ label: c === "none" ? "Tanpa kategori" : CATEGORY_LABEL[c] ?? c, href: `/layanan?kategori=${c}`, active: cat === c })),
  ];
  const none = p.rows.length === 0 && p.unpublished.length === 0;
  const category = (r: CommercialRow) => (r.category ? CATEGORY_LABEL[r.category] ?? r.category : "Tanpa kategori");
  const minutes = (r: CommercialRow) => `${(r.prepMin ?? 0) + (r.treatmentMin ?? 0) + (r.bufferMin ?? 0)} menit`;
  const columns: [DataColumn<Listed>, ...DataColumn<Listed>[]] = [
    { id: "nama", label: "Layanan", cell: (r) => <ItemCell href={`/layanan/${r.itemId}`} name={r.name} code={"state" in r ? `${r.code} · belum bisa dibooking atau dijual` : r.code} /> },
    { id: "kategori", label: "Kategori", cell: (r) => ("state" in r ? null : category(r)) },
    { id: "durasi", label: "Durasi", numeric: true, cell: (r) => ("state" in r ? null : <span className="whitespace-nowrap">{minutes(r)}</span>) },
    { id: "booking", label: "Booking online", cell: (r) => ("state" in r ? null : r.onlineBookable ? "Bisa" : "Tidak") },
    { id: "harga", label: "Harga normal", numeric: true, cell: (r) => ("state" in r ? null : <span className="font-semibold">{rupiah(r.normalPrice)}</span>) },
    { id: "status", label: "Status", cell: (r) => status(r) ?? <StatusBadge tone="success">Aktif</StatusBadge> },
  ];
  return (
    <ListPage noun="layanan"
      title="Master Layanan"
      subtitle="Perawatan yang bisa dibooking dan dijual, dengan durasi dan harganya."
      primaryAction={p.canEdit && !none ? { label: "Tambah Layanan", href: "/layanan/baru", icon: <Plus /> } : p.role === "facility_head" ? { label: "Angka Awal Klinis", href: "/layanan/angka-awal", icon: <ClipboardCheck /> } : undefined}
      filters={used.length > 1 ? filters : undefined}
      search={none ? undefined : { name: "cari", label: "Cari nama atau kode", value: cari || undefined, action: "/layanan", keep: cat ? { kategori: cat } : undefined }}
      state={
        none
          ? { kind: "empty", art: <RakKosongScene />, message: "Belum ada layanan.", ...(p.canEdit && { action: "Tambah Layanan", actionHref: "/layanan/baru" }) }
          : rows.length === 0
          ? { kind: "filtered-empty", message: `Tidak ada layanan yang cocok dengan "${cari}".`, clearHref: cat ? `/layanan?kategori=${cat}` : "/layanan" }
          : { kind: "rows" }
      }
    >
      <TableOrRows label="Daftar layanan" columns={columns} rows={rows} rowKey={(r) => r.itemId} row={(r) => (
        <Row
          key={r.itemId}
          href={`/layanan/${r.itemId}`}
          title={r.name}
          subtitle={"state" in r ? `${r.code} · belum bisa dibooking atau dijual` : [category(r), minutes(r).replace(" ", "\u00a0"), r.onlineBookable ? "booking online" : null].filter(Boolean).join(" · ")}
          badge={status(r)}
          trailing={"state" in r ? undefined : <span className="font-semibold tabular-nums">{rupiah(r.normalPrice)}</span>}
        />
      )} />
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat layanan" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
