// Produk & Bahan (Katalog & Harga; UX-25, PR-41): every item's active version with price and tax; items with a
// clinical change waiting for review are marked. Every member reads it (commercial projection);
// Owner, Admin Pusat and Manager add items. Services stand in Master Layanan and packages in Templat Paket; here they are one filter away (AU-goods-20).
import type { Metadata } from "next";
import { FileUp, Plus, Store } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RakKosongScene } from "../../../components/art/scenes";
import { branchHref } from "../../../components/shell/branch-select";
import type { DataColumn } from "../../../components/templates/data-table";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows } from "../../../components/templates/rows";
import { ListPage, Row } from "../../../components/templates/templates";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { CommercialRow, UnpublishedRow } from "../../../modules/catalog/catalog";
import { READERS as SERVICE_READERS } from "../layanan/data";
import { loadCatalog } from "./data";
import { KIND_LABEL, rupiah, STATE_LABEL, TAX_LABEL } from "./labels";
import { RefusedPage } from "./page-parts";

export const metadata: Metadata = { title: "Produk & Bahan" };
const GOODS = ["product", "material"];

type Listed = (CommercialRow | UnpublishedRow) & { empty?: boolean; stopped?: boolean }; // `state`: no active version yet; `stopped`: stopped package or inactive stock item; `empty`: a package without contents
const status = (r: Listed) =>
  "state" in r ? <StatusBadge tone={r.state === "pending_review" ? "warning" : "neutral"}>{STATE_LABEL[r.state] ?? r.state}</StatusBadge>
    : r.stopped ? <StatusBadge tone="locked">{r.kind === "material" ? "Nonaktif" : "Tidak dijual"}</StatusBadge>
    : r.empty ? <StatusBadge tone="warning">Isi paket belum diatur</StatusBadge>
    : r.pendingReview ? <StatusBadge tone="warning">Menunggu review</StatusBadge> : undefined;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadCatalog();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <RefusedPage title="Produk & Bahan" object="katalog" page="/katalog" />;
  const kind = typeof q.jenis === "string" && KIND_LABEL[q.jenis] ? q.jenis : null;
  // NAV-4 search (audit E2-14): name or code, case-insensitive, server-side; the type filter is kept.
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const hit = (r: { name: string; code: string }) => !cari || `${r.name} ${r.code}`.toLocaleLowerCase("id").includes(cari.toLocaleLowerCase("id"));
  // A search looks through every kind. Items without an active version come first: someone still has to finish them.
  const rows: Listed[] = [...p.unpublished, ...p.rows].filter((r) => (kind ? r.kind === kind : cari !== "" || GOODS.includes(r.kind)) && hit(r)).map((r) => ({ ...r, empty: p.empty.has(r.versionId), stopped: p.stopped.has(r.itemId) }));
  // Audit E2-06: a service opens in Master Layanan (one detail and edit path) for the roles that open it.
  const opensServices = (SERVICE_READERS as readonly string[]).includes(p.role);
  const href = (r: { kind: string; itemId: string }) => (r.kind === "service" && opensServices ? `/layanan/${r.itemId}` : `/katalog/${r.itemId}`);
  const picture = (r: Listed) => (GOODS.includes(r.kind) ? p.photos[r.itemId] ?? null : undefined); // a service or package has none
  const clear = kind ? `/katalog?jenis=${kind}` : "/katalog";
  const at = (jenis: string) => branchHref("/katalog", "", { jenis, cari });
  const filters = [{ label: "Produk & bahan", href: at(""), active: !kind }, ...["product", "material", "package", "service"].map((k) => ({ label: KIND_LABEL[k], href: at(k), active: kind === k }))];
  const none = p.rows.length === 0 && p.unpublished.length === 0;
  const columns: [DataColumn<Listed>, ...DataColumn<Listed>[]] = [
    { id: "nama", label: "Item", cell: (r) => <ItemCell href={href(r)} name={r.name} picture={picture(r)} code={"state" in r ? `${r.code} · belum bisa dijual` : r.code} /> },
    { id: "jenis", label: "Jenis", cell: (r) => KIND_LABEL[r.kind] },
    { id: "pajak", label: "Pajak", cell: (r) => ("state" in r || r.kind === "material" ? null : TAX_LABEL[r.taxCategory]) },
    { id: "harga", label: "Harga normal", numeric: true, cell: (r) => ("state" in r ? null : r.kind === "material" ? "Tidak dijual" : <span className="font-semibold">{rupiah(r.normalPrice)}</span>), off: (r) => r.kind === "material" },
    { id: "status", label: "Status", cell: (r) => status(r) ?? <StatusBadge tone="success">Aktif</StatusBadge> },
  ];
  return (
    <ListPage noun="item"
      title="Produk & Bahan"
      subtitle="Harga dan pajak tiap produk dan bahan. Bahan dipakai saat perawatan, tidak dijual."
      primaryAction={p.canEdit && !none ? { label: "Tambah Item", href: "/katalog/baru", icon: <Plus /> } : undefined}
      secondary={[
        // T-035: branch prices for every member; the Owner changes them there (PR-42).
        { label: "Harga Cabang", href: "/katalog/harga-cabang", icon: <Store /> },
        // GAP-07: catalog and branch prices from a spreadsheet (Owner, Admin Pusat).
        ...(p.role === "owner" || p.role === "admin_pusat" ? [{ label: "Impor dari Spreadsheet", href: "/katalog/impor", icon: <FileUp /> }] : []),
      ]}
      filters={none ? undefined : filters}
      search={none ? undefined : { name: "cari", label: "Cari nama atau kode", value: cari || undefined, action: "/katalog", keep: kind ? { jenis: kind } : undefined }}
      state={
        none
          ? { kind: "empty", art: <RakKosongScene />, message: "Belum ada item di katalog.", ...(p.canEdit && { action: "Tambah Item", actionHref: "/katalog/baru" }) }
          : rows.length > 0
            ? { kind: "rows" }
            : cari
              ? { kind: "filtered-empty", message: `Tidak ada item yang cocok dengan "${cari}".`, clearHref: clear }
              : kind ? { kind: "filtered-empty", message: `Tidak ada item jenis ${KIND_LABEL[kind]}.`, clearHref: "/katalog" }
                : { kind: "empty", art: <RakKosongScene />, message: "Belum ada produk atau bahan di katalog.", ...(p.canEdit && { action: "Tambah Item", actionHref: "/katalog/baru" }) }
      }
    >
      <TableOrRows label="Item katalog" columns={columns} rows={rows} rowKey={(r) => r.itemId} row={(r) => (
        <Row
          key={r.itemId}
          href={href(r)}
          title={r.name}
          picture={picture(r)}
          subtitle={`${KIND_LABEL[r.kind]} · ${r.code}${"state" in r ? " · belum bisa dijual" : ""}`}
          badge={status(r)}
          trailing={"state" in r ? undefined : r.kind === "material" ? <span className="text-muted-foreground">Tidak dijual</span> : <span className="font-semibold tabular-nums">{rupiah(r.normalPrice)}</span>}
        />
      )} />
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat katalog" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
