// Bayar di Muka (GF-9, 0536): money for a sent PO before its goods come. Finance; at most the value still to come. The advances not used yet stand under it.
import type { Metadata } from "next";
import { Suspense } from "react";
import { DataTable } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { Section } from "../../../stok/frame";
import { loadAdvance } from "../../data";
import { AskBranch, branchQ, Main, NotOkState, Saved } from "../../frame";
import { date, METHOD, PAY_UNBLOCK, rp } from "../../labels";
import { AdvanceForm } from "../pay-forms";
import { activeAccount } from "../pay-model";

const TITLE = "Bayar di Muka";
export const metadata: Metadata = { title: `${TITLE} · Pembelian` };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ searchParams }: Props) {
  const q = await searchParams;
  const d = await loadAdvance(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/pembelian/utang" who="pay" />;
  if (!d.p.can_pay) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title={TITLE} page="/pembelian/utang" who="pay" />;
  if (d.all) return <><PageTitle title={TITLE} subtitle="Untuk PO yang barangnya belum datang." back={{ label: "Utang Pemasok", href: "/pembelian/utang" }} /><AskBranch branches={d.p.branches} path="/pembelian/utang/muka" /></>;
  const back = `/pembelian/utang${branchQ(d.p.role, d.branch.id)}`, free = d.orders.filter((o) => !o.blocked);
  return (
    <>
      <PageTitle title={TITLE} subtitle={`Untuk PO ${d.branch.name} yang barangnya belum datang`} back={{ label: "Utang Pemasok", href: back }} />
      <Saved ok={q.ok} />
      {d.orders.filter((o) => o.blocked).map((o) => <BlockedState key={o.id} reason={`${o.number}, ${o.supplier_name}: ${PAY_UNBLOCK[o.blocked!].label.toLowerCase()}`} unblock={PAY_UNBLOCK[o.blocked!].how} />)}
      {free.length === 0 ? <BlockedState reason="Belum ada PO terkirim yang bisa dibayar di muka" unblock="PO tampil di sini setelah ditandai terkirim dan selama barangnya belum datang semua" /> : (
        <AdvanceForm key={free.map((o) => `${o.id}${o.left}`).join()} ctx={d.ctx} branch={d.branch.id} today={d.today} back={back} orders={free.map((o) => {
          const a = activeAccount(d.accounts, o.supplier_id);
          return { id: o.id, supplier: o.supplier_id, label: `${o.number} · ${o.supplier_name}`, left: Number(o.left), account: a && { bank: a.bank, number: a.number, holder: a.holder } };
        })} />
      )}
      {d.unused.length > 0 && (
        <Section id="muka-sisa" title={`Uang muka yang belum dipakai (${d.unused.length})`} description="Dipakai dari halaman faktur pemasoknya, atau dari daftar Pembayaran di Utang Pemasok.">
          <DataTable caption="Uang muka yang belum dipakai" rows={d.unused} rowKey={(x) => x.id} columns={[
            { id: "pemasok", label: "Pemasok", cell: (x) => <ItemCell name={x.supplier_name} code={x.po_number ?? undefined} /> },
            { id: "tanggal", label: "Dibayar", cell: (x) => date(x.paid_on) },
            { id: "cara", label: "Cara bayar", cell: (x) => `${METHOD[x.method]}${x.reference ? ` · ${x.reference}` : ""}` },
            { id: "sisa", label: "Belum dipakai", numeric: true, cell: (x) => rp(x.unallocated) },
          ]} />
        </Section>
      )}
    </>
  );
}

export default function BayarDiMukaPage(props: Props) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body {...props} /></Suspense></Main>;
}
