// Retur ke Pemasok over the batches each supplier delivered (T-066 writer).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { loadReturns } from "../../data";
import { ReturnForm } from "../../forms";
import { AskBranch, branchQ, Main, NotOkState, wideRole } from "../../frame";
import { NO_RETURN } from "../../labels";

export const metadata: Metadata = { title: "Retur ke Pemasok · Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { cabang, batch } = await searchParams;
  const d = await loadReturns(typeof cabang === "string" ? cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Retur ke Pemasok" page="/pembelian/retur" who="giveBack" />;
  if (!d.p.can_return) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Retur ke Pemasok" page="/pembelian/retur" who="giveBack" />;
  // under "Semua Cabang" nothing was read yet, so the page asks instead of saying that nothing can go back (AU-goods-2)
  if (d.all) return <><PageTitle title="Retur ke Pemasok" back={{ label: "Retur", href: "/pembelian/retur" }} /><AskBranch branches={d.p.branches} path="/pembelian/retur/baru" ask="Dikembalikan dari cabang mana?" /></>;
  const list = `/pembelian/retur${branchQ(d.p.role, d.branch.id)}`;
  return (
    <>
      <PageTitle title="Retur ke Pemasok" subtitle={`Kembalikan barang dari ${d.branch.name}`} back={{ label: "Retur", href: list }} />
      {d.returnable.length === 0 ? (
        <>
          <BlockedState reason={NO_RETURN} unblock="Barang bisa diretur setelah penerimaannya dicatat" />
          <Link href={`/pembelian/penerimaan${branchQ(d.p.role, d.branch.id)}`} className="justify-self-start text-sm font-medium text-primary underline-offset-2 hover:underline">Buka Penerimaan</Link>
        </>
      ) : (
        <ReturnForm key={d.branch.id} ctx={d.ctx} branch={wideRole(d.p.role) ? d.branch.id : null} done={list} suppliers={d.p.suppliers.filter((s) => d.returnable.some((b) => b.supplier_id === s.id))}
          batches={d.returnable} start={d.returnable.find((b) => b.batch_id === batch)} />
      )}
    </>
  );
}

export default function ReturKePemasokPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
