// Pembelian ▸ Penerimaan (UX-52, 19:143): the goods receipts at a branch, or at every branch under "Semua Cabang"; what purchasing prepared and
// the pharmacist confirms stands first (0234). Terima Barang without a PO for pharmacist and purchasing. GRNI for cost readers only.
import type { Metadata } from "next";
import { PackagePlus, Pill } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { DataTable, Pager, UntilTier } from "../../../../components/templates/data-table";
import { ListPage, Row, RowList } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { Section } from "../../stok/frame";
import { loadReceipts, RECEIPTS_SHOWN } from "../data";
import { Corrected, Counted, factLink, listQ, Main, NotOkState, Saved, siblings } from "../frame";
import { canSee, date, qty, REVIEW_STATE, rp } from "../labels";

export const metadata: Metadata = { title: "Penerimaan · Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadReceipts(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Penerimaan" page="/pembelian/po" />;
  if (!canSee(d.p.role, "penerimaan")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Penerimaan" page="/pembelian/po" />;
  const bq = listQ(d);
  const names = new Map(d.p.branches.map((b) => [b.id, b.name]));
  type Receipt = (typeof d.receipts)[number];
  return (
    <ListPage as="section" title="Penerimaan" subtitle="Barang yang sudah datang dari pemasok, yang terbaru di atas." {...siblings(d.p.role, "penerimaan", bq)}
      secondary={["pharmacist", "owner"].includes(d.p.role) ? [{ label: "Aturan Pembelian Obat", href: `/pembelian/aturan-obat${bq}`, icon: <Pill /> }] : undefined}
      primaryAction={d.p.can_receive ? { label: "Terima Barang", href: `/pembelian/penerimaan/baru${bq}`, icon: <PackagePlus /> } : undefined}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.p.branches} active={d.all ? "" : d.branch.id} path="/pembelian/penerimaan" />}
      toolbar={<Saved ok={q.ok} />}
      state={d.receipts.length === 0 && d.drafts.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: d.all ? "Belum ada penerimaan barang." : "Belum ada penerimaan barang di cabang ini." } : { kind: "rows" }}>
      {d.drafts.length > 0 && (
        <Section id="penerimaan-disiapkan" title={`Menunggu Apoteker (${d.drafts.filter((x) => x.state === "waiting").length})`} description="Disiapkan bagian Pembelian. Barang masuk stok setelah Apoteker mengonfirmasinya.">
          <RowList label="Penerimaan yang disiapkan">
            {d.drafts.map((x) => (
              <Row key={x.id} href={`/pembelian/penerimaan/disiapkan/${x.id}`} title={x.supplier_name}
                badge={<StatusBadge tone={x.state === "waiting" ? "warning" : "danger"}>{x.state === "waiting" ? "Menunggu Apoteker" : "Dikembalikan"}</StatusBadge>}
                subtitle={[d.all && names.get(x.branch_id), x.po_number ?? "Tanpa PO", `${x.lines.length} baris barang`, `disiapkan ${date(x.prepared_at)}`].filter(Boolean).join(" · ")} />
            ))}
          </RowList>
        </Section>
      )}
      {d.receipts.length > 0 && <DataTable caption="Daftar penerimaan" from="40em" rows={d.receipts} rowKey={(r) => r.id} columns={[
        { id: "tanggal", label: "Tanggal", cell: (r) => <><Link href={`/pembelian/penerimaan/${r.id}`} className={`${factLink} whitespace-nowrap`}>{date(r.received_at)}</Link>{d.all && <UntilTier at="t4">{names.get(r.branch_id) ?? ""}</UntilTier>}{r.delivery_note && <UntilTier at="t3">{`Surat jalan ${r.delivery_note}`}</UntilTier>}</> },
        ...(d.all ? [{ id: "cabang", label: "Cabang", at: "t4" as const, cell: (r: Receipt) => names.get(r.branch_id) ?? "" }] : []),
        { id: "pemasok", label: "Pemasok", cell: (r) => r.supplier_name },
        { id: "po", label: "PO", cell: (r) => (r.po_id && r.po_number ? <Link href={`/pembelian/po/${r.po_id}`} className={`${factLink} whitespace-nowrap`}>{r.po_number}</Link> : "Tanpa PO"), off: (r) => !r.po_id },
        { id: "surat", label: "Surat jalan", at: "t3", cell: (r) => r.delivery_note || "Belum diisi", off: (r) => !r.delivery_note },
        { id: "barang", label: "Barang", fill: true, cell: (r) => (
          <ul className="m-0 grid list-none gap-1 p-0">
            {r.lines.map((l) => (
              <li key={l.receipt_id} className="grid min-w-0 gap-x-4 [overflow-wrap:anywhere] @t4/page:grid-cols-[minmax(0,1fr)_auto] @t4/page:items-baseline">
                <span className="min-w-0"><Counted not={!!r.reversed}>{`${l.item}, ${qty(l.quantity)} ${l.unit}`}</Counted><span className="block text-xs text-muted-foreground">{`Batch ${l.batch_no}`}</span></span>
                {(l.grni != null || l.invoiced) && <span className="min-w-0 text-xs text-muted-foreground @t4/page:text-right">{l.grni != null && <span className="tabular-nums @t4/page:block @t4/page:text-sm @t4/page:text-foreground"><Counted not={!!r.reversed}>{rp(l.grni)}</Counted></span>}{l.grni != null && l.invoiced && <span className="@t4/page:hidden"> · </span>}{l.invoiced && "Sudah difakturkan"}</span>}
              </li>
            ))}
          </ul>
        ) },
        ...(d.receipts.some((r) => r.reversed || r.review) ? [{ id: "status", label: "Status", cell: (r: Receipt) => (r.reversed ? <Corrected />
          : r.review ? <StatusBadge tone={REVIEW_STATE[r.review.state].tone}>{REVIEW_STATE[r.review.state].label}</StatusBadge> : "Diterima"), off: (r: Receipt) => !r.reversed && !r.review }] : []),
      ]} />}
      {d.receipts.length === RECEIPTS_SHOWN && <Pager text={`Menampilkan ${RECEIPTS_SHOWN} penerimaan terbaru.`} />}
    </ListPage>
  );
}

export default function PenerimaanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
