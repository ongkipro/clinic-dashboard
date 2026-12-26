// Permintaan Barang (GF-3): what the branch asked for and what is asked of it. Kirim Transfer and Buat PO open filled in; a refusal says why. No prices, no patients.
import { cn } from "cn";
import { PackagePlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList, SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import type { GoodsRequest, RequestState } from "../../../../modules/inventory/requests";
import { NotOkState, Section, wideRole } from "../frame";
import { date, dayOf, qty } from "../labels";
import { ASKERS, loadRequests } from "./data";
import { RefuseForm, WithdrawForm } from "./forms";

export const metadata: Metadata = { title: "Permintaan Barang" };
const TITLE = "Permintaan Barang";
const STATE: Record<RequestState, { label: string; tone: StatusTone }> = {
  asked: { label: "Diminta", tone: "warning" }, part: { label: "Dipenuhi sebagian", tone: "warning" }, done: { label: "Dipenuhi", tone: "success" }, refused: { label: "Ditolak", tone: "danger" }, cancelled: { label: "Dibatalkan", tone: "locked" },
};
const TRANSFER: Record<string, string> = { sent: "dalam perjalanan", received: "sudah diterima", cancelled: "dibatalkan" };
const PO: Record<string, string> = { draft: "masih draf", sent: "sudah dipesan", partially_received: "datang sebagian", received: "sudah datang", cancelled: "dibatalkan" };
const LINK = "font-medium text-primary no-underline hover:underline";

const place = (r: GoodsRequest) => r.to_branch ?? "Pembelian";
const goods = (r: GoodsRequest) => (
  <ul className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm">
    {r.lines.map((l) => <li key={l.item_id} className="[overflow-wrap:anywhere]">{`${l.name}, ${qty(l.quantity, l.unit)}`}{l.given > 0 && <span className="text-muted-foreground">{` (dikirim atau dipesan ${qty(l.given, l.unit)})`}</span>}</li>)}
  </ul>
);
const answers = (r: GoodsRequest) => r.links.length > 0 && (
  <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
    {r.links.map((k, i) => <span key={k.transfer_id ?? k.po_id}>{i > 0 && "; "}<Link className={LINK} href={k.transfer_id ? `/pembelian/transfer/${k.transfer_id}` : `/pembelian/po/${k.po_id}`}>{k.transfer_id ? "Transfer" : k.number}</Link>{` ${dayOf(k.at)}, ${(k.transfer_id ? TRANSFER : PO)[k.state] ?? k.state}`}</span>)}
  </p>
);
function OpenRow({ r, ctx, mine }: { r: GoodsRequest; ctx: Parameters<typeof RefuseForm>[0]["ctx"]; mine: boolean }) {
  const to = r.to_branch_id ? `/pembelian/transfer/baru?permintaan=${r.id}&cabang=${r.to_branch_id}` : `/pembelian/po/baru?permintaan=${r.id}&cabang=${r.branch_id}`;
  return (
    <li id={r.id} className="grid min-w-0 gap-3 p-4 text-sm">
      <ItemCell name={mine ? `Ke ${place(r)}` : r.to_branch_id ? `${r.branch} minta ke ${place(r)}` : `${r.branch} minta dibelikan`} badge={<StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>}
        code={[`Diminta ${dayOf(r.requested_at)}${r.by ? ` oleh ${r.by}` : ""}`, r.needed_by && `perlu sebelum ${date(r.needed_by)}`].filter(Boolean).join(" · ")} />
      {goods(r)}
      {r.note && <p className="m-0 text-muted-foreground [overflow-wrap:anywhere]">{r.note}</p>}
      {answers(r)}
      {(r.answers || mine) && <div className="flex min-w-0 flex-wrap items-start gap-2">
        {r.answers && <Link href={to} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>{r.to_branch_id ? "Kirim Transfer" : "Buat PO"}</Link>}
        {r.answers && !mine && <RefuseForm ctx={ctx} request={r.id} who={r.branch} rest={r.state === "part"} />}
        {mine && <WithdrawForm ctx={ctx} request={r.id} what={`ke ${place(r)}`} />}
      </div>}
    </li>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [d, sp] = [await loadRequests(), await searchParams];
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/permintaan" />;
  const open = d.requests.filter((r) => r.state === "asked" || r.state === "part");
  const own = open.filter((r) => r.own), toAnswer = open.filter((r) => !r.own);
  const closed = d.requests.filter((r) => !open.includes(r)).sort((a, b) => b.requested_at.localeCompare(a.requested_at));
  const asks = ASKERS.has(d.role);
  const list = (rows: GoodsRequest[], label: string, mine: boolean) => (
    <ul aria-label={label} className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0">{rows.map((r) => <OpenRow key={r.id} r={r} ctx={d.ctx} mine={mine} />)}</ul>
  );
  return (
    <Announcer>
      <ListPage as="section" title={TITLE} subtitle={wideRole(d.role) ? "Barang yang diminta cabang ke cabang lain atau ke Pembelian." : "Barang yang diminta cabang ini, dan yang diminta cabang lain dari sini."}
        primaryAction={asks ? { label: "Minta Barang", href: "/stok/permintaan/baru", icon: <PackagePlus /> } : undefined}
        toolbar={<>{sp.ok === "diminta" && <SuccessNotice message="Permintaan dikirim." />}<Announcement /></>}
        state={d.requests.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: asks ? "Belum ada permintaan barang. Bila stok kurang, minta ke cabang lain atau ke Pembelian." : "Belum ada cabang yang meminta barang." } : { kind: "rows" }}>
        {toAnswer.length > 0 && <Section id="perlu-dijawab" title={`Perlu dijawab (${toAnswer.length})`} description="Kirim seluruhnya, sebagian, atau tolak dengan alasan.">{list(toAnswer, "Permintaan yang perlu dijawab", false)}</Section>}
        {own.length > 0 && <Section id="menunggu" title={`Menunggu jawaban (${own.length})`} description="Yang diminta cabang ini.">{list(own, "Permintaan cabang ini", true)}</Section>}
        {closed.length > 0 && (
          <Section id="selesai" title={`Selesai (${closed.length})`} description="Dari 60 hari terakhir.">
            <DataTable caption="Permintaan selesai" rows={closed} rowKey={(r) => r.id} columns={[
              { id: "ke", label: "Permintaan", cell: (r) => <ItemCell name={r.own ? `Ke ${place(r)}` : `${r.branch} ke ${place(r)}`} code={dayOf(r.requested_at)} /> },
              { id: "status", label: "Status", cell: (r) => <StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge> },
              { id: "barang", label: "Barang", fill: true, cell: (r) => <>{goods(r)}{r.reason && <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{`Alasan: ${r.reason}`}</p>}{answers(r)}</> },
            ]} />
          </Section>
        )}
      </ListPage>
    </Announcer>
  );
}

export default function PermintaanBarangPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
