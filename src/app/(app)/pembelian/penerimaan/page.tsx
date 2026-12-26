// Pembelian ▸ Penerimaan (UX-52, 19:143): the goods receipts at a branch, or at every branch under "Semua Cabang"; what purchasing prepared and
// the pharmacist confirms stands first (0234). Terima Barang without a PO for pharmacist and purchasing. GRNI for cost readers only.
import type { Metadata } from "next";
import { PackagePlus, Pill } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { BranchSelect, branchHref } from "../../../../components/shell/branch-select";
import { DataTable, Pager, UntilTier } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage, Row, RowList } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { Section, Two } from "../../stok/frame";
import { loadReceipts, RECEIPTS_SHOWN, searchOf } from "../data";
import { Corrected, Counted, factLink, listQ, Main, NotOkState, Saved, siblings, wideRole } from "../frame";
import { canSee, date, qty, REVIEW_STATE, rp } from "../labels";

export const metadata: Metadata = { title: "Penerimaan · Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const cari = searchOf(q.cari);
  const d = await loadReceipts(typeof q.cabang === "string" ? q.cabang : undefined, cari, q.hal);
  if (d.kind !== "ok") return <NotOkState d={d} title="Penerimaan" page="/pembelian/po" who="penerimaan" />;
  if (!canSee(d.p.role, "penerimaan")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Penerimaan" page="/pembelian/po" who="penerimaan" />;
  const bq = listQ(d);
  const names = new Map(d.p.branches.map((b) => [b.id, b.name]));
  const cabang = wideRole(d.p.role) && !d.all ? d.branch.id : "";
  const none = d.total === 0 && !cari;
  type Receipt = (typeof d.receipts)[number];
  // What the goods of one receipt cost by the order; null: a line without its price.
  const value = (r: Receipt) => (r.lines.some((l) => l.grni == null) ? null : r.lines.reduce((n, l) => n + l.grni!, 0));
  const invoice = (r: Receipt) => { const due = r.lines.filter((l) => !l.bonus), open = due.filter((l) => !l.invoiced); return due.length === 0 ? "Tidak ditagih" : open.length === 0 ? "Sudah difakturkan" : <StatusBadge tone="warning">{open.length < due.length ? "Sebagian difakturkan" : "Belum difakturkan"}</StatusBadge>; };
  const state = (r: Receipt) => (r.reversed ? <Corrected /> : <span className="grid min-w-0 justify-items-start gap-1">{r.review && <StatusBadge tone={REVIEW_STATE[r.review.state].tone}>{REVIEW_STATE[r.review.state].label}</StatusBadge>}{d.p.money ? invoice(r) : !r.review && "Diterima"}</span>);
  return (
    <ListPage noun="penerimaan" as="section" title="Penerimaan" subtitle="Barang yang sudah datang dari pemasok, yang terbaru di atas." {...siblings(d.p.role, "penerimaan", bq)}
      secondary={["pharmacist", "owner"].includes(d.p.role) ? [{ label: "Aturan Pembelian Obat", href: `/pembelian/aturan-obat${bq}`, icon: <Pill /> }] : undefined}
      primaryAction={d.p.can_receive ? { label: "Terima Barang", href: `/pembelian/penerimaan/baru${bq}`, icon: <PackagePlus /> } : undefined}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.p.branches} active={d.all ? "" : d.branch.id} path="/pembelian/penerimaan" keep={{ cari }} />}
      search={none ? undefined : { name: "cari", label: "Cari nomor, pemasok, atau barang", value: cari || undefined, action: "/pembelian/penerimaan", keep: cabang ? { cabang } : undefined }}
      toolbar={<Saved ok={q.ok} />}
      state={d.total === 0 && cari ? { kind: "filtered-empty", message: `Tidak ada penerimaan yang cocok dengan "${cari}".`, clearHref: `/pembelian/penerimaan${bq}` } : none && d.drafts.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: d.all ? "Belum ada penerimaan barang." : "Belum ada penerimaan barang di cabang ini." } : { kind: "rows" }}>
      {d.drafts.length > 0 && !cari && (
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
        { id: "tanggal", label: "Tanggal", cell: (r) => <ItemCell href={`/pembelian/penerimaan/${r.id}`} name={date(r.received_at)} code={<>{r.delivery_note ? `Surat jalan ${r.delivery_note}` : "Tanpa surat jalan"}{d.all && <UntilTier at="t5">{names.get(r.branch_id) ?? ""}</UntilTier>}</>} /> },
        ...(d.all ? [{ id: "cabang", label: "Cabang", at: "t5" as const, cell: (r: Receipt) => <span className="block min-w-28">{names.get(r.branch_id) ?? ""}</span> }] : []),
        { id: "pemasok", label: "Pemasok", cell: (r) => <><span className="block @t4/page:min-w-36">{r.supplier_name}</span><UntilTier at="t4"><span className="whitespace-nowrap">{r.po_number ?? "Tanpa PO"}</span></UntilTier></> },
        { id: "po", label: "PO", at: "t4", cell: (r) => (r.po_id && r.po_number ? <Link href={`/pembelian/po/${r.po_id}`} className={`${factLink} whitespace-nowrap`}>{r.po_number}</Link> : "Tanpa PO"), off: (r) => !r.po_id },
        // the first goods and how many more; every line with its batch and price stands in the receipt
        { id: "barang", label: "Barang", cell: (r) => <><Two a={<Counted not={!!r.reversed}>{`${r.lines[0].item}, ${qty(r.lines[0].quantity)} ${r.lines[0].unit}`}</Counted>}
          b={[`${r.lines[0].bonus ? "Bonus, batch" : "Batch"} ${r.lines[0].batch_no}`, r.lines.length > 1 && `dan ${r.lines.length - 1} baris lain`].filter(Boolean).join(", ")} />{d.p.money && value(r) !== null && <UntilTier at="t3"><Counted not={!!r.reversed}>{rp(value(r)!)}</Counted></UntilTier>}</> },
        ...(d.p.money ? [{ id: "nilai", label: "Nilai", numeric: true, at: "t3" as const, cell: (r: Receipt) => { const v = value(r); return v === null ? "Belum tersedia" : <span className="whitespace-nowrap"><Counted not={!!r.reversed}>{rp(v)}</Counted></span>; }, off: (r: Receipt) => value(r) === null }] : []),
        ...(d.p.money || d.receipts.some((r) => r.reversed || r.review) ? [{ id: "status", label: "Status", cell: state }] : []),
      ]} />}
      {d.total > RECEIPTS_SHOWN && <Pager text={`Baris ${(d.page - 1) * RECEIPTS_SHOWN + 1} sampai ${(d.page - 1) * RECEIPTS_SHOWN + d.receipts.length} dari ${d.total}.`}
        pages={{ current: d.page, count: Math.ceil(d.total / RECEIPTS_SHOWN), href: (hal) => branchHref("/pembelian/penerimaan", cabang, { cari, hal: String(hal) }) }} />}
    </ListPage>
  );
}

export default function PenerimaanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
