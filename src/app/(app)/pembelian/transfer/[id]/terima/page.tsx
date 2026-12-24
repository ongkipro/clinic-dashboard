// Terima Transfer (0247): the receiving branch counts the parcel per batch. A page of its own; without the right to receive it says why.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../../components/ui/states";
import { loadTransfer } from "../../../data";
import { Fresh } from "../../../forms";
import { Main, NotOkState } from "../../../frame";
import { date, TRANSFER_STATE } from "../../../labels";
import { ReceiveTransferForm } from "../../case-forms";

export const metadata: Metadata = { title: "Terima Transfer — Pembelian — Clinic Dashboard" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadTransfer(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Terima Transfer" page="/pembelian/transfer" missing="Transfer tidak ditemukan di cabang ini." />;
  if (!d.p.can_transfer) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Terima Transfer" page="/pembelian/transfer" />;
  const t = d.transfer;
  return (
    <>
      <PageTitle title="Terima Transfer" subtitle={`Dari ${t.from_branch} ke ${t.to_branch}`} back={{ label: "Rincian Transfer", href: `/pembelian/transfer/${t.id}` }} />
      {!t.can_receive ? <BlockedState reason={t.state === "sent" ? `Hanya ${t.to_branch} yang dapat menerima transfer ini` : `Transfer ini sudah ${TRANSFER_STATE[t.state]?.label.toLowerCase() ?? "selesai"}`} unblock="Buka rinciannya untuk melihat keadaannya" />
        : t.depots.length === 0 ? <BlockedState reason="Cabang ini belum punya depot yang aktif" unblock="Aktifkan depot dulu di halaman Depot" />
        : <Fresh key={t.id}><ReceiveTransferForm ctx={d.ctx} transfer={t.id} from={t.from_branch} depots={t.depots} cold={t.cold}
            lines={t.lines.map((l) => ({ id: l.id, name: l.name, unit: l.unit, batch_no: l.batch_no, expiry: date(l.expiry), quantity: Number(l.quantity) }))} /></Fresh>}
    </>
  );
}

export default function TerimaTransferPage({ params }: { params: Promise<{ id: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
