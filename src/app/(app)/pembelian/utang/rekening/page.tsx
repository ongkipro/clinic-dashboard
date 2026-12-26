// Rekening Pemasok (GF-9, 0536): where each supplier is paid; what waits for a second person first. The numbers before stand on the supplier's own page.
import type { Metadata } from "next";
import { Suspense } from "react";
import { ListPage, RowList } from "../../../../../components/templates/templates";
import { loadAccounts } from "../../data";
import { Main, NotOkState } from "../../frame";
import { matches } from "../../labels";
import { SupplierAccounts } from "../pay-forms";
import { accountRows } from "../pay-model";

const TITLE = "Rekening Pemasok";
const ABOUT = "Rekening tujuan transfer. Yang baru dipakai setelah diperiksa orang kedua.";
const PAGE = "/pembelian/utang/rekening";
export const metadata: Metadata = { title: `${TITLE} · Pembelian` };
const STANDS = [["diperiksa", "Menunggu diperiksa"], ["kosong", "Belum dicatat"], ["dipakai", "Dipakai"]] as const;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ searchParams }: Props) {
  const q = await searchParams;
  const d = await loadAccounts();
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/pembelian/utang" who="account" />;
  if (!d.accounts) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title={TITLE} page="/pembelian/utang" who="account" />;
  const cari = typeof q.cari === "string" ? q.cari : "";
  const of = (id: string) => d.accounts!.filter((a) => a.supplier_id === id);
  const waits = (id: string) => Number(of(id).some((a) => a.state === "waiting"));
  const known = d.p.suppliers.filter((s) => s.active || of(s.id).length > 0);
  // where a supplier stands: what waits first in the choice, because a transfer waits for it
  const stands = (id: string) => (waits(id) ? "diperiksa" : of(id).some((a) => a.state === "active") ? "dipakai" : "kosong");
  const show = STANDS.some(([k]) => k === q.status) ? (q.status as string) : "";
  const found = known.filter((s) => matches(cari, s.name, ...of(s.id).flatMap((a) => [a.number, a.holder]))).sort((a, b) => waits(b.id) - waits(a.id) || a.name.localeCompare(b.name));
  const rows = found.filter((s) => !show || stands(s.id) === show), ready = known.filter((s) => of(s.id).some((a) => a.state === "active")).length;
  const href = (status: string) => { const u = new URLSearchParams({ ...(cari && { cari }), ...(status && { status }) }).toString(); return u ? `${PAGE}?${u}` : PAGE; };
  return (
    <ListPage as="section" title={TITLE} noun="pemasok" subtitle={known.length > 0 ? `${ABOUT} ${ready} dari ${known.length} pemasok punya rekening yang dipakai.` : ABOUT} back={{ label: "Utang Pemasok", href: "/pembelian/utang" }}
      search={{ name: "cari", label: "Cari pemasok atau nomor rekening", value: cari, action: PAGE, keep: show ? { status: show } : undefined }}
      sort={[["", "Semua"], ...STANDS].map(([k, label]) => ({ label, href: href(k), active: k === show, count: k ? found.filter((s) => stands(s.id) === k).length : found.length }))} sortLabel="Rekening"
      state={rows.length > 0 ? { kind: "rows" } : cari || show ? { kind: "filtered-empty", message: "Tidak ada pemasok yang cocok.", clearHref: PAGE } : { kind: "empty", message: "Belum ada pemasok." }}>
      <RowList label={TITLE}>
        {rows.map((s) => (
          <li key={s.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-1 px-[16px] py-3 @t3/page:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <h2 className="m-0 text-sm leading-5 font-semibold text-foreground [overflow-wrap:anywhere]">{s.name}</h2>
            <SupplierAccounts ctx={d.ctx} supplier={s.id} name={s.name} rows={accountRows(of(s.id))} may={d.p.role !== "auditor"} />
          </li>
        ))}
      </RowList>
    </ListPage>
  );
}

export default function RekeningPemasokPage(props: Props) {
  return <Main><Suspense fallback={<ListPage as="section" title={TITLE} subtitle={ABOUT} state={{ kind: "loading" }} />}><Body {...props} /></Suspense></Main>;
}
