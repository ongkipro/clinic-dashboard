// Kirim Transfer: fit sealed stock from a depot of this branch to another branch (T-061 writer); pharmacist and purchasing.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { formatQtyId } from "../../../../../modules/import/sheet";
import { fromStore, missing } from "../../../../../modules/inventory/requests";
import { loadTransfers, loadWish } from "../../data";
import { TransferForm } from "../../forms";
import { AskBranch, branchQ, card, Main, NotOkState, wideRole } from "../../frame";
import { qty, transferBlock } from "../../labels";

export const metadata: Metadata = { title: "Kirim Transfer · Pembelian" };
const NOTE = "m-0 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground [overflow-wrap:anywhere]";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { cabang, permintaan, batch } = await searchParams;
  const d = await loadTransfers(typeof cabang === "string" ? cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Kirim Transfer" page="/pembelian/transfer" who="send" />;
  if (!d.p.can_transfer) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Kirim Transfer" page="/pembelian/transfer" who="send" />;
  const list = `/pembelian/transfer${branchQ(d.p.role, d.branch.id)}`;
  if (d.all) return <><PageTitle title="Kirim Transfer" back={{ label: "Transfer Antar Cabang", href: "/pembelian/transfer" }} /><AskBranch branches={d.p.branches} path="/pembelian/transfer/baru" ask="Dikirim dari cabang mana?" /></>;
  const w = permintaan ? await loadWish(permintaan) : null;
  const wish = w?.kind === "ok" && w.wish?.to_branch_id === d.branch.id ? w.wish : null; // GF-3: filled from the request of the other branch
  const want = wish ? missing(wish) : [];
  const pick = wish && fromStore(want, d.holdings);
  const slow = wish ? undefined : d.holdings.find((h) => h.batch_id === batch);
  const others = d.p.destinations.filter((b) => b.id !== d.branch.id);
  const block = transferBlock(others.length, d.holdings.length);
  return (
    <>
      <PageTitle title="Kirim Transfer" subtitle={`Dari ${d.branch.name} ke cabang lain`} back={{ label: "Transfer Antar Cabang", href: list }} />
      {permintaan && !wish && <p role="note" className={NOTE}>Permintaan ini sudah dijawab atau dibatalkan. Transfer tetap bisa dibuat sendiri.</p>}
      {wish && <p role="note" className={NOTE}>{`${wish.branch} meminta ${want.map((x) => `${x.name} · ${qty(x.quantity)} ${x.unit}`).join(", ")}. ${pick ? "Terisi dengan batch yang paling dekat kedaluwarsa. Periksa jumlahnya, boleh dikirim sebagian." : "Barang itu tidak ada di gudang cabang ini. Tolak permintaannya dengan alasan."}`}</p>}
      {block ? <p role="status" className={`${card} m-0 text-sm text-muted-foreground`}>{block}</p> : (
        <TransferForm key={`${d.branch.id}${wish?.id ?? ""}`} wish={wish ? { id: wish.id, to: wish.branch_id, from: pick?.depot ?? null, rows: pick?.rows.map((r) => ({ batch: r.batch, quantity: formatQtyId(r.quantity) })) ?? [] } : slow ? { id: null, to: "", from: slow.depot_id, rows: [{ batch: slow.batch_id, quantity: "" }] } : undefined} ctx={d.ctx} branch={wideRole(d.p.role) ? d.branch.id : null} done={list} days={d.days} branches={others} depots={d.depots.filter((x) => x.kind !== "ruang").map((x) => ({ id: x.id, name: x.name }))}
          batches={d.holdings.map((h) => ({ depot_id: h.depot_id, batch_id: h.batch_id, medicine: d.medicine.includes(h.item_id), label: `${h.name} · ${h.batch_no} · ${qty(h.quantity)} ${h.unit}` }))} />
      )}
    </>
  );
}

export default function KirimTransferPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
