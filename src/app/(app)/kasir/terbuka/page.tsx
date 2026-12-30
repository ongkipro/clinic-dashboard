// Kasir ▸ Tagihan Terbuka (19:113): issued tagihan still owing (belum dibayar, sebagian), oldest first.
import { Search } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { Pager } from "../../../../components/templates/data-table";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { loadOpen } from "../data";
import { Main, NotOkState, TIGHT, wide } from "../frame";
import { PAYERS, rp, SEGMENTS } from "../labels";
import { OpenBills } from "./table";

export const metadata: Metadata = { title: "Tagihan Terbuka · Kasir" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const hal = typeof sp.hal === "string" && /^[1-9]\d{0,3}$/.test(sp.hal) ? Number(sp.hal) : 1;
  const d = await loadOpen(typeof sp.cabang === "string" ? sp.cabang : undefined, hal);
  if (d.kind !== "ok") return <NotOkState d={d} title="Tagihan Terbuka" page="/kasir/terbuka" />;
  const { l } = d;
  const keep = wide(d.role) ? `?cabang=${l.branch.id}` : "";
  const findHref = `/kasir${keep}#cari-tagihan`;
  const from = (l.page - 1) * 200;
  const href = (n: number) => `/kasir/terbuka?${new URLSearchParams({ ...(wide(d.role) ? { cabang: l.branch.id } : {}), hal: String(n) })}`;
  return (
    <div className={TIGHT}><ListPage noun="tagihan" as="section" title="Tagihan Terbuka" subtitle={l.total === 0 ? "Tagihan yang belum dibayar atau baru dibayar sebagian." : `${l.total} tagihan belum lunas, sisanya ${rp(l.owed)}.`} tabs={SEGMENTS("terbuka", d.role, keep)}
      branch={wide(d.role) && <BranchSelect ctx={d.ctx} branches={d.branches} active={l.branch.id} path="/kasir/terbuka" />}
      secondary={[{ label: "Cari Tagihan Lama", href: findHref, icon: <Search aria-hidden="true" /> }]}
      state={l.total === 0 ? { kind: "empty", message: "Tidak ada tagihan yang belum lunas." } : { kind: "rows" }}>
      <OpenBills rows={d.open} pays={PAYERS.has(d.role)} tz={d.tz ?? "Asia/Jakarta"} more={l.total > 200 ? findHref : null} />
      {l.total > 200 && <Pager text={`Baris ${from + 1} sampai ${from + l.rows.length} dari ${l.total}.`} pages={{ current: l.page, count: Math.ceil(l.total / 200), href }} />}
    </ListPage></div>
  );
}

export default function TerbukaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
