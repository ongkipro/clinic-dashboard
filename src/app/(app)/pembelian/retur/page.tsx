// Pembelian ▸ Retur (UX-52, 19:145): the returns to suppliers at a branch (reason, batch, credit note state for cost
// readers); Retur ke Pemasok has a page of its own, or a line here says why it cannot open.
import { Undo2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { type DataColumn, DataTable, UntilTier } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadReturns } from "../data";
import { factLink, listQ, Main, muted, NotOkState, Saved } from "../frame";
import { canSee, CREDIT_STATE, date, NO_RETURN, qty, RETURN_REASON, rp, SEGMENTS } from "../labels";

export const metadata: Metadata = { title: "Retur — Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadReturns(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Retur" page="/pembelian/retur" />;
  if (!canSee(d.p.role, "retur")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Retur" page="/pembelian/retur" />;
  const bq = listQ(d);
  const names = new Map(d.p.branches.map((b) => [b.id, b.name]));
  type Return = (typeof d.returns)[number];
  const money: DataColumn<Return>[] = d.p.money ? [
    { id: "nilai", label: "Nilai", numeric: true, cell: (r) => (r.value != null ? rp(r.value) : "Belum tersedia"), off: (r) => r.value == null },
    { id: "kredit", label: "Nota kredit", cell: (r) => (r.expectation ? <StatusBadge tone={CREDIT_STATE[r.expectation.state].tone}>{CREDIT_STATE[r.expectation.state].label}</StatusBadge> : "Tidak ada"), off: (r) => !r.expectation },
  ] : [];
  return (
    <ListPage as="section" title="Retur" subtitle="Barang yang dikembalikan ke pemasok, dengan alasannya." tabs={SEGMENTS(d.p.role, "retur", bq)}
      primaryAction={d.p.can_return && (d.all || d.returnable.length > 0) ? { label: "Retur ke Pemasok", href: `/pembelian/retur/baru${bq}`, icon: <Undo2 /> } : undefined}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.p.branches} active={d.all ? "" : d.branch.id} path="/pembelian/retur" />}
      toolbar={<><Saved ok={q.ok} />{d.p.can_return && !d.all && d.returnable.length === 0 && <p className={muted}>{NO_RETURN}</p>}</>}
      state={d.returns.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: d.all ? "Belum ada retur ke pemasok." : "Belum ada retur ke pemasok di cabang ini." } : { kind: "rows" }}>
      <DataTable caption="Daftar retur" from="64em" rows={d.returns} rowKey={(r) => r.id} columns={[
        { id: "barang", label: "Barang", cell: (r) => <ItemCell name={r.item} code={<>{`Batch ${r.batch_no}`}{d.all && <UntilTier at="t5">{names.get(r.branch_id) ?? ""}</UntilTier>}</>} /> },
        ...(d.all ? [{ id: "cabang", label: "Cabang", at: "t5" as const, cell: (r: Return) => names.get(r.branch_id) ?? "" }] : []),
        { id: "jumlah", label: "Jumlah", numeric: true, cell: (r) => `${qty(r.quantity)} ${r.unit}` },
        { id: "pemasok", label: "Pemasok", cell: (r) => r.supplier_name },
        { id: "alasan", label: "Alasan", cell: (r) => <>{RETURN_REASON[r.reason]}<span className="block text-xs text-muted-foreground">{r.note}</span></> },
        { id: "tanggal", label: "Tanggal", cell: (r) => date(r.returned_at) },
        ...money,
        { id: "cetak", label: "Surat retur", cell: (r) => <Link href={`/pembelian/retur/${r.id}/cetak`} className={factLink}>Cetak<span className="sr-only">{` surat retur ${r.item}`}</span></Link> },
      ]} />
    </ListPage>
  );
}

export default function ReturPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
