// A receipt purchasing prepared (0234, STOCK-33): the pharmacist checks and confirms it, or sends it back with a reason. Nothing is in stock yet.
import { ClipboardCheck, Pencil } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DataTable } from "../../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../../components/templates/person";
import { DetailPage } from "../../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../../components/ui/status-badge";
import { BlockedState, LoadingList } from "../../../../../../components/ui/states";
import { loadDraft } from "../../../data";
import { branchQ, factLink, Main, NotOkState, Saved } from "../../../frame";
import { canSee, date, qty } from "../../../labels";
import { DraftClose } from "../../../rules-forms";

export const metadata: Metadata = { title: "Penerimaan yang Disiapkan · Pembelian" };
const TITLE = "Penerimaan yang Disiapkan";
const STATE = { waiting: { tone: "warning", label: "Menunggu Apoteker" }, returned: { tone: "danger", label: "Dikembalikan" }, confirmed: { tone: "success", label: "Sudah masuk stok" } } as const;
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { ok } = await searchParams;
  const d = await loadDraft(id);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/pembelian/po" who="penerimaan" />;
  if (!canSee(d.p.role, "penerimaan")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title={TITLE} page="/pembelian/po" who="penerimaan" />;
  const x = d.draft;
  const waiting = x.state === "waiting";
  return (
    <>
      <DetailPage as="section" title={x.supplier_name} subtitle={TITLE} avatar={<ClipboardCheck />} back={{ label: "Penerimaan", href: `/pembelian/penerimaan${branchQ(d.p.role, x.branch_id)}` }} status={STATE[x.state]}
        primaryAction={waiting && d.p.role === "pharmacist" ? { label: "Periksa dan Konfirmasi", href: `/pembelian/penerimaan/baru?siap=${x.id}`, icon: <ClipboardCheck /> }
          : x.state === "returned" && d.p.can_receive ? { label: "Perbaiki Isiannya", href: `/pembelian/penerimaan/baru?siap=${x.id}`, icon: <Pencil /> } : undefined}
        facts={[["PO", x.po_id && x.po_number ? <Link key="o" href={`/pembelian/po/${x.po_id}`} className={factLink}>{x.po_number}</Link> : "Tanpa PO"], ["Disiapkan", `${date(x.prepared_at)} oleh ${x.prepared_by}`], ["Nomor surat jalan", x.delivery_note ?? "Tidak dicatat"], ...(x.checks.mismatch ? [["Yang tidak cocok", x.checks.mismatch] as [string, string]] : [])]}
        sections={[{ id: "disiapkan-barang", label: "Barang yang disiapkan", content: (
          <DataTable caption="Barang yang disiapkan" rows={x.lines} rowKey={(l) => `${l.item_id}${l.batch_no}${l.expiry}${l.quantity}${l.bonus}`} columns={[
            { id: "barang", label: "Barang", cell: (l) => <ItemCell name={l.name} code={`Batch ${l.batch_no}`} badge={l.bonus && <StatusBadge tone="neutral">Bonus</StatusBadge>} /> },
            { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (l) => date(l.expiry) },
            { id: "jumlah", label: "Jumlah", numeric: true, cell: (l) => `${qty(l.quantity)} ${l.unit}` },
          ]} />
        ) }]}>
        <div className="grid min-w-0 gap-4 empty:hidden">
          <Saved ok={waiting ? ok : undefined} />
          {x.state === "returned" && <BlockedState reason={`Dikembalikan: ${x.close_reason}`} unblock={d.p.can_receive ? "Perbaiki isiannya, lalu simpan lagi" : "Bagian Pembelian memperbaikinya"} />}
        </div>
      </DetailPage>
      {waiting && d.p.can_receive && <DraftClose ctx={d.ctx} id={x.id} />}
    </>
  );
}

export default function DisiapkanPage(props: Props) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body {...props} /></Suspense></Main>;
}
