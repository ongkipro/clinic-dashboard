// Katalog & Harga (UX-25, PR-41): every item's active version with price and tax; items with a
// clinical change waiting for review are marked. Every member reads it (commercial projection);
// Owner, Admin Pusat and Manager add items.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, Row, RowList } from "../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { READERS as SERVICE_READERS } from "../layanan/data";
import { loadCatalog } from "./data";
import { KIND_LABEL, rupiah, STATE_LABEL, TAX_LABEL } from "./labels";

export const metadata: Metadata = { title: "Katalog — Clinic Dashboard" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadCatalog();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState object="katalog" />;
  const kind = typeof q.jenis === "string" && KIND_LABEL[q.jenis] ? q.jenis : null;
  // NAV-4 search (audit E2-14): name or code, case-insensitive, server-side; the type filter is kept.
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const hit = (r: { name: string; code: string }) => !cari || `${r.name} ${r.code}`.toLocaleLowerCase("id").includes(cari.toLocaleLowerCase("id"));
  const rows = p.rows.filter((r) => (!kind || r.kind === kind) && hit(r));
  const unpublished = p.unpublished.filter((r) => (!kind || r.kind === kind) && hit(r));
  // Audit E2-06: a service opens in Master Layanan (one detail and edit path) for the roles that open it.
  const opensServices = (SERVICE_READERS as readonly string[]).includes(p.role);
  const href = (r: { kind: string; itemId: string }) => (r.kind === "service" && opensServices ? `/layanan/${r.itemId}` : `/katalog/${r.itemId}`);
  const clear = kind ? `/katalog?jenis=${kind}` : "/katalog";
  const filters = [{ label: "Semua", href: "/katalog", active: !kind }, ...Object.entries(KIND_LABEL).map(([k, l]) => ({ label: l, href: `/katalog?jenis=${k}`, active: kind === k }))];
  return (
    <ListPage
      title="Katalog & Harga"
      primaryAction={p.canEdit ? { label: "Tambah Item", href: "/katalog/baru" } : undefined}
      filters={filters}
      search={{ name: "cari", label: "Cari nama atau kode", value: cari || undefined, action: "/katalog", keep: kind ? { jenis: kind } : undefined }}
      state={
        p.rows.length === 0 && p.unpublished.length === 0
          ? { kind: "empty", message: p.canEdit ? "Belum ada item di katalog. Tambahkan layanan atau produk pertama." : "Belum ada item di katalog." }
          : rows.length === 0 && unpublished.length === 0
            ? cari
              ? { kind: "filtered-empty", message: `Tidak ada item yang cocok dengan "${cari}".`, clearHref: clear }
              : { kind: "filtered-empty", message: `Tidak ada item jenis ${KIND_LABEL[kind!]}.`, clearHref: "/katalog" }
            : { kind: "rows" }
      }
    >
      {/* T-035: branch prices for every member; the Owner changes them there (PR-42). */}
      <div className="flex min-w-0 flex-wrap gap-x-5">
        <Link href="/katalog/harga-cabang" className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Harga Cabang</Link>
        {/* GAP-07: catalog and branch prices from a spreadsheet (Owner, Admin Pusat). */}
        {(p.role === "owner" || p.role === "admin_pusat") && (
          <Link href="/katalog/impor" className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Impor dari Spreadsheet</Link>
        )}
      </div>
      {unpublished.length > 0 && (
        <RowList label="Belum aktif">
          {unpublished.map((r) => (
            <Row key={r.itemId} href={href(r)} title={r.name} subtitle={`${KIND_LABEL[r.kind]} · ${r.code} · belum bisa dijual`}>
              <StatusBadge tone={r.state === "pending_review" ? "warning" : "neutral"}>{STATE_LABEL[r.state] ?? r.state}</StatusBadge>
            </Row>
          ))}
        </RowList>
      )}
      <RowList label="Item katalog">
        {rows.map((r) => (
          <Row
            key={r.itemId}
            href={href(r)}
            title={r.name}
            subtitle={`${KIND_LABEL[r.kind]} · ${r.code} · ${TAX_LABEL[r.taxCategory]}`}
            trailing={<span className="font-semibold tabular-nums">{rupiah(r.normalPrice)}</span>}
          >
            {r.pendingReview && <StatusBadge tone="warning">Menunggu review</StatusBadge>}
          </Row>
        ))}
      </RowList>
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
