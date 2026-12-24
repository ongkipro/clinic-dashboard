// Kasir ▸ Tagihan Terbuka (19:113): issued tagihan still owing (belum dibayar, sebagian), oldest first.
import type { Metadata } from "next";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { DataTable } from "../../../../components/templates/data-table";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { loadQueue } from "../data";
import { Main, NotOkState, TIGHT, wide } from "../frame";
import { openColumns } from "../invoice-table";
import { PAYERS, rp, SEGMENTS } from "../labels";

export const metadata: Metadata = { title: "Tagihan Terbuka · Kasir" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadQueue(typeof sp.cabang === "string" ? sp.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Tagihan Terbuka" page="/kasir/terbuka" />;
  const q = d.q;
  const keep = wide(d.role) ? `?cabang=${q.branch.id}` : "";
  return (
    <div className={TIGHT}><ListPage as="section" title="Tagihan Terbuka" subtitle={q.open.length === 0 ? "Tagihan yang belum dibayar atau baru dibayar sebagian." : `${q.open.length} tagihan belum lunas, sisanya ${rp(q.open.reduce((s, r) => s + r.outstanding, 0))}.`} tabs={SEGMENTS("terbuka", d.role, keep)}
      branch={wide(d.role) && <BranchSelect ctx={d.ctx} branches={d.branches} active={q.branch.id} path="/kasir/terbuka" />}
      state={q.open.length === 0 ? { kind: "empty", message: "Tidak ada tagihan yang belum lunas." } : { kind: "rows" }}>
      <DataTable caption="Belum lunas" from="32em" rows={q.open} rowKey={(r) => r.id} columns={openColumns(PAYERS.has(d.role))} />
    </ListPage></div>
  );
}

export default function TerbukaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
