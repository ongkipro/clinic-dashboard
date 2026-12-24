// Kirim Transfer: fit sealed stock from a depot of this branch to another branch (T-061 writer); pharmacist and purchasing.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { loadTransfers } from "../../data";
import { TransferForm } from "../../forms";
import { Fresh } from "../../form-parts";
import { AskBranch, branchQ, card, Main, NotOkState } from "../../frame";
import { qty, transferBlock } from "../../labels";

export const metadata: Metadata = { title: "Kirim Transfer · Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { cabang } = await searchParams;
  const d = await loadTransfers(typeof cabang === "string" ? cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Kirim Transfer" page="/pembelian/transfer" />;
  if (!d.p.can_transfer) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Kirim Transfer" page="/pembelian/transfer" />;
  const list = `/pembelian/transfer${branchQ(d.p.role, d.branch.id)}`;
  if (d.all) return <><PageTitle title="Kirim Transfer" back={{ label: "Transfer Antar Cabang", href: "/pembelian/transfer" }} /><AskBranch branches={d.p.branches} path="/pembelian/transfer/baru" ask="Dikirim dari cabang mana?" /></>;
  const others = d.p.destinations.filter((b) => b.id !== d.branch.id);
  const block = transferBlock(others.length, d.holdings.length);
  return (
    <>
      <PageTitle title="Kirim Transfer" subtitle={`Dari ${d.branch.name} ke cabang lain`} back={{ label: "Transfer Antar Cabang", href: list }} />
      {block ? <p role="status" className={`${card} m-0 text-sm text-muted-foreground`}>{block}</p> : (
        <Fresh key={d.branch.id}><TransferForm ctx={d.ctx} done={list} today={d.today} branches={others} depots={d.depots.filter((x) => x.kind !== "ruang").map((x) => ({ id: x.id, name: x.name }))}
          batches={d.holdings.map((h) => ({ depot_id: h.depot_id, batch_id: h.batch_id, medicine: d.medicine.includes(h.item_id), label: `${h.name} · ${h.batch_no} · ${qty(h.quantity)} ${h.unit}` }))} /></Fresh>
      )}
    </>
  );
}

export default function KirimTransferPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
