// Pembelian ▸ Retur (UX-52, 19:145): the returns to suppliers at a branch (reason, batch, credit note state for cost
// readers); Retur ke Pemasok has a page of its own, or a line here says why it cannot open.
import { Undo2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { BranchSelect, branchHref } from "../../../../components/shell/branch-select";
import { type DataColumn, DataTable, Pager, pageOf, UntilTier } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadReturns, searchOf } from "../data";
import { factLink, listQ, Main, muted, NotOkState, Saved, siblings, wideRole } from "../frame";
import { canSee, CREDIT_STATE, date, matches, NO_RETURN, qty, RETURN_REASON, rp } from "../labels";

export const metadata: Metadata = { title: "Retur · Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadReturns(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Retur" page="/pembelian/retur" who="retur" />;
  if (!canSee(d.p.role, "retur")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Retur" page="/pembelian/retur" who="retur" />;
  const bq = listQ(d);
  const names = new Map(d.p.branches.map((b) => [b.id, b.name]));
  type Return = (typeof d.returns)[number];
  const cari = searchOf(q.cari);
  const cabang = wideRole(d.p.role) && !d.all ? d.branch.id : "";
  const page = pageOf(d.returns.filter((r) => matches(cari, r.item, r.batch_no, r.supplier_name, r.note)), q.hal);
  const credit = (r: Return) => r.expectation && <StatusBadge tone={CREDIT_STATE[r.expectation.state].tone}>{CREDIT_STATE[r.expectation.state].label}</StatusBadge>;
  const money: DataColumn<Return>[] = d.p.money ? [
    { id: "nilai", label: "Nilai", numeric: true, cell: (r) => (r.value != null ? rp(r.value) : "Belum tersedia"), off: (r) => r.value == null },
    { id: "kredit", label: "Nota kredit", at: "t3", cell: (r) => credit(r) ?? "Tidak ada", off: (r) => !r.expectation },
  ] : [];
  return (
    <ListPage noun="retur" as="section" title="Retur" subtitle="Barang yang dikembalikan ke pemasok, dengan alasannya." {...siblings(d.p.role, "retur", bq)}
      primaryAction={d.p.can_return && (d.all || d.returnable.length > 0) ? { label: "Retur ke Pemasok", href: `/pembelian/retur/baru${bq}`, icon: <Undo2 /> } : undefined}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.p.branches} active={d.all ? "" : d.branch.id} path="/pembelian/retur" keep={{ cari }} />}
      search={d.returns.length === 0 ? undefined : { name: "cari", label: "Cari barang, batch, atau pemasok", value: cari || undefined, action: "/pembelian/retur", keep: cabang ? { cabang } : undefined }}
      toolbar={<><Saved ok={q.ok} />{d.p.can_return && !d.all && d.returnable.length === 0 && <p className={muted}>{NO_RETURN}</p>}</>}
      state={d.returns.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: d.all ? "Belum ada retur ke pemasok." : "Belum ada retur ke pemasok di cabang ini." } : page.rows.length === 0 ? { kind: "filtered-empty", message: `Tidak ada retur yang cocok dengan "${cari}".`, clearHref: `/pembelian/retur${bq}` } : { kind: "rows" }}>
      <DataTable caption="Daftar retur" from="40em" rows={page.rows} rowKey={(r) => r.id} columns={[
        { id: "barang", label: "Barang", cell: (r) => <ItemCell name={r.item} code={<>{`Batch ${r.batch_no}`}<UntilTier at="t4">{date(r.returned_at)}</UntilTier>{d.all && <UntilTier at="t5">{names.get(r.branch_id) ?? ""}</UntilTier>}</>} /> },
        ...(d.all ? [{ id: "cabang", label: "Cabang", at: "t5" as const, cell: (r: Return) => names.get(r.branch_id) ?? "" }] : []),
        { id: "jumlah", label: "Jumlah", numeric: true, cell: (r) => `${qty(r.quantity)} ${r.unit}` },
        { id: "pemasok", label: "Pemasok", cell: (r) => <>{r.supplier_name}<UntilTier at="t4">{RETURN_REASON[r.reason]}</UntilTier>{d.p.money && r.expectation && <UntilTier at="t3">{credit(r)}</UntilTier>}</> },
        { id: "alasan", label: "Alasan", at: "t4", cell: (r) => <>{RETURN_REASON[r.reason]}<span className="block text-xs text-muted-foreground">{r.note}</span></> },
        { id: "tanggal", label: "Tanggal", at: "t4", cell: (r) => date(r.returned_at) },
        ...money,
        { id: "cetak", label: "Surat retur", cell: (r) => <Link href={`/pembelian/retur/${r.id}/cetak`} className={factLink}>Cetak<span className="sr-only">{` surat retur ${r.item}`}</span></Link> },
      ]} />
      <Pager text={page.text} pages={{ current: page.current, count: page.count, href: (hal) => branchHref("/pembelian/retur", cabang, { cari, hal: String(hal) }) }} />
    </ListPage>
  );
}

export default function ReturPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
