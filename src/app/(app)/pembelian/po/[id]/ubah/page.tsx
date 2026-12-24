// Ubah PO: a draft's items, quantities, prices, arrival date and note (po_save). A page of its own, because the lines are many; saving a
// change withdraws the owner's approval or a waiting request (0196), which the page says first.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../../components/ui/states";
import { loadPo } from "../../../data";
import { Main, NotOkState, wideRole } from "../../../frame";
import { canSee } from "../../../labels";
import { Fresh } from "../../../form-parts";
import { PoForm } from "../../po-form";
import { editable } from "./model";

export const metadata: Metadata = { title: "Ubah PO · Pembelian" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadPo(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Ubah PO" page="/pembelian/po" />;
  if (!canSee(d.p.role, "po") || !d.p.can_po) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Ubah PO" page="/pembelian/po" />;
  const { po, approval } = d;
  const lines = editable(po);
  const items = [...d.p.items.map(({ id: i, name, unit }) => ({ id: i, name, unit })), ...po.lines.filter((l) => l.active && !d.p.items.some((i) => i.id === l.item_id)).map((l) => ({ id: l.item_id, name: l.name, unit: l.unit }))];
  const live = approval.request?.state;
  return (
    <>
      <PageTitle title={`Ubah ${po.number}`} back={{ label: po.number, href: `/pembelian/po/${po.id}` }}
        subtitle={`Pemasok ${po.supplier_name}.${lines.ok ? " Pemasok tidak dapat diganti; batalkan PO ini dan buat baru bila pemasoknya lain." : ""}`} />
      {!lines.ok ? <BlockedState reason={lines.reason} unblock={lines.unblock} /> : (
        <>
          {approval.needed && (live === "approved" || live === "pending") && (
            <p role="note" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-foreground">
              {live === "approved" ? "PO ini sudah disetujui Owner. Bila Anda menyimpan perubahan, persetujuannya tidak berlaku lagi dan perlu diminta ulang." : "PO ini sedang menunggu Owner. Bila Anda menyimpan perubahan, permintaannya batal dan perlu diminta ulang."}
            </p>
          )}
          {d.facts.signature?.current && <p role="note" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-foreground">Surat pesanan ini sudah ditandatangani Apoteker. Bila Anda menyimpan perubahan, tanda tangannya tidak berlaku lagi.</p>}
          <Fresh><PoForm ctx={d.ctx} back={`/pembelian/po/${po.id}`} branch={wideRole(d.p.role) ? po.branch_id : null} po={{ id: po.id, supplier: po.supplier_id, expected: po.expected_date, note: po.note, version: d.facts.version }} lines={lines.lines} items={items} packs={d.packs} last={d.last} /></Fresh>
        </>
      )}
    </>
  );
}

export default function PoEditPage({ params }: { params: Promise<{ id: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
