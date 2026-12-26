// Pembelian ▸ Transfer (UX-52, 19:144; r1 P1-1): inter-branch transfers to and from the branch (T-061's writers): what is on its way, with
// what the receiving branch (Terima Transfer) or the sender (cancel) can do, differences that are not settled (0247), then the finished ones. Kirim Transfer has a page of its
// own, or a line here says why it cannot open. Pharmacist and purchasing write; stock readers read.
import { cn } from "cn";
import { Truck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadTransfers } from "../data";
import { TransferActions } from "../forms";
import { listQ, Main, muted, NotOkState, Saved, siblings } from "../frame";
import { Section } from "../../stok/frame";
import { canSee, date, qty, TRANSFER_STATE, transferBlock } from "../labels";

export const metadata: Metadata = { title: "Transfer Antar Cabang · Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadTransfers(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Transfer Antar Cabang" page="/pembelian/transfer" who="transfer" />;
  if (!canSee(d.p.role, "transfer")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Transfer Antar Cabang" page="/pembelian/transfer" who="transfer" />;
  const inter = d.transfers.filter((t) => t.kind === "inter");
  const way = inter.filter((t) => t.state === "sent");
  const done = inter.filter((t) => t.state !== "sent");
  const block = d.all ? null : transferBlock(d.p.destinations.filter((b) => b.id !== d.branch.id).length, d.holdings.length);
  const bq = listQ(d);
  const mine = new Set(d.p.branches.map((b) => b.id));
  type Transfer = (typeof inter)[number];
  const incoming = (t: Transfer) => (d.all ? mine.has(t.to_branch_id) : t.to_branch_id === d.branch.id);
  const outgoing = (t: Transfer) => (d.all ? mine.has(t.from_branch_id) : t.from_branch_id === d.branch.id);
  const other = (t: Transfer) => (d.all ? `${t.from_branch} ke ${t.to_branch}` : incoming(t) ? `Dari ${t.from_branch}` : `Ke ${t.to_branch}`);
  const badge = (t: Transfer) => <StatusBadge tone={TRANSFER_STATE[t.state]?.tone ?? "neutral"}>{TRANSFER_STATE[t.state]?.label ?? "Status tidak dikenal"}</StatusBadge>;
  const goods = (t: Transfer) => (
    <ul className="m-0 grid list-none gap-1 p-0">
      {t.lines.map((l) => <li key={l.id} className="[overflow-wrap:anywhere]">{`${l.name}, ${qty(l.quantity)} ${l.unit}`}<span className="block text-xs text-muted-foreground">{`Batch ${l.batch_no}`}</span></li>)}
    </ul>
  );
  return (
    <ListPage as="section" title="Transfer Antar Cabang" subtitle="Stok yang dikirim ke cabang lain dan yang datang dari cabang lain." {...siblings(d.p.role, "transfer", bq)}
      primaryAction={d.p.can_transfer && !block ? { label: "Kirim Transfer", href: `/pembelian/transfer/baru${bq}`, icon: <Truck /> } : undefined}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.p.branches} active={d.all ? "" : d.branch.id} path="/pembelian/transfer" />}
      toolbar={<><Saved ok={way.some(outgoing) ? q.ok : undefined} />{d.p.can_transfer && block && <p className={muted}>{block}</p>}</>}
      state={inter.length + d.open.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: d.all ? "Belum ada transfer antar cabang." : "Belum ada transfer antar cabang untuk cabang ini." } : { kind: "rows" }}>
      {d.open.length > 0 && (
        <Section id="transfer-selisih" title={`Selisih (${d.open.length})`} description="Transfer yang datang kurang atau rusak dan belum selesai.">
          <DataTable caption="Selisih transfer" rows={d.open} rowKey={(t) => t.id} columns={[
            { id: "cabang", label: "Transfer", cell: (t) => <ItemCell name={`${t.from_branch} ke ${t.to_branch}`} href={`/pembelian/transfer/${t.id}`} /> },
            { id: "status", label: "Yang ditunggu", cell: (t) => <StatusBadge tone={t.late ? "danger" : "warning"}>{t.open > 0 ? (t.late ? "Lewat batas keputusan" : "Keputusan Manajer pengirim") : t.waiting > 0 ? "Persetujuan" : "Pemusnahan di cabang tujuan"}</StatusBadge> },
            { id: "diterima", label: "Diterima", cell: (t) => date(t.received_at) },
            { id: "batas", label: "Diputuskan paling lambat", cell: (t) => date(t.due_on) },
          ]} />
        </Section>
      )}
      {way.length > 0 && (
        <Section id="transfer-jalan" title={`Dalam perjalanan (${way.length})`} description="Stoknya baru bertambah setelah cabang tujuan menerimanya.">
          <ul aria-label="Transfer dalam perjalanan" className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0">
            {way.map((t) => (
              <li key={t.id} className="grid min-w-0 gap-3 p-4 text-sm">
                <ItemCell name={other(t)} href={`/pembelian/transfer/${t.id}`} badge={badge(t)} code={[`Dikirim ${date(t.created_at)}`, t.from_depot && `dari ${t.from_depot}`].filter(Boolean).join(" · ")} />
                {goods(t)}
                {d.p.can_transfer && (incoming(t) || outgoing(t)) && (
                  <div className="flex min-w-0 flex-wrap items-start gap-2">
                    {incoming(t) && <Link href={`/pembelian/transfer/${t.id}/terima`} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>Terima Transfer</Link>}
                    <TransferActions ctx={d.ctx} transfer={t.id} canCancel={outgoing(t)}
                      summary={`ke ${t.to_branch} (${t.lines.map((l) => `${l.name} batch ${l.batch_no} ${qty(l.quantity)} ${l.unit}`).join(", ")})`} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {done.length > 0 && (
        <Section id="transfer-selesai" title={`Selesai (${done.length})`} description="Sudah diterima atau dibatalkan, dari 60 hari terakhir.">
          <DataTable caption="Transfer selesai" rows={done} rowKey={(t) => t.id} columns={[
            { id: "cabang", label: "Cabang", cell: (t) => <ItemCell name={other(t)} href={`/pembelian/transfer/${t.id}`} /> },
            { id: "status", label: "Status", cell: badge },
            { id: "tanggal", label: "Tanggal kirim", cell: (t) => date(t.created_at) },
            { id: "depot", label: "Depot", cell: (t) => [t.from_depot, t.to_depot].filter(Boolean).join(" ke ") || "Belum tersedia", off: (t) => !t.from_depot && !t.to_depot },
            { id: "barang", label: "Barang", fill: true, cell: goods },
          ]} />
        </Section>
      )}
    </ListPage>
  );
}

export default function TransferPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
