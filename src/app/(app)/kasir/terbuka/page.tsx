// Kasir ▸ Tagihan Terbuka (19:113): issued tagihan still owing (belum dibayar, sebagian), oldest first.
import { Search } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { activeZone } from "../../active-zone";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { loadOpen } from "../data";
import { Main, NotOkState, TIGHT, wide } from "../frame";
import { PAYERS, rp, SEGMENTS } from "../labels";
import { OpenBills } from "./table";

export const metadata: Metadata = { title: "Tagihan Terbuka · Kasir" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadOpen(typeof sp.cabang === "string" ? sp.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Tagihan Terbuka" page="/kasir/terbuka" />;
  const q = d.q;
  const keep = wide(d.role) ? `?cabang=${q.branch.id}` : "";
  return (
    <div className={TIGHT}><ListPage noun="tagihan" as="section" title="Tagihan Terbuka" subtitle={q.open.length === 0 ? "Tagihan yang belum dibayar atau baru dibayar sebagian." : `${q.open.length} tagihan belum lunas, sisanya ${rp(q.open.reduce((s, r) => s + r.outstanding, 0))}.`} tabs={SEGMENTS("terbuka", d.role, keep)}
      branch={wide(d.role) && <BranchSelect ctx={d.ctx} branches={d.branches} active={q.branch.id} path="/kasir/terbuka" />}
      secondary={[{ label: "Cari Tagihan Lama", href: `/kasir${keep}#cari-tagihan`, icon: <Search aria-hidden="true" /> }]}
      state={q.open.length === 0 ? { kind: "empty", message: "Tidak ada tagihan yang belum lunas." } : { kind: "rows" }}>
      <OpenBills rows={d.open} pays={PAYERS.has(d.role)} tz={await activeZone()} />
    </ListPage></div>
  );
}

export default function TerbukaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
