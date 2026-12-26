// Cetak Label Wadah (GF-10): what stands on each pot of one making.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../../components/ui/states";
import { STORE_LABEL } from "../../../../apotek/labels";
import { NotOkState } from "../../../frame";
import { date, dayOf } from "../../../labels";
import { loadMaking } from "../../data";
import { PotLabels } from "../../pot-labels";

const TITLE = "Cetak Label Wadah";
export const metadata: Metadata = { title: TITLE };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, d = await loadMaking(id);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/racik" />;
  const { making: m, clinic } = d.data, gone = Number(m.left) === 0;
  return (
    <>
      <PageTitle title={TITLE} subtitle={`${m.item.name}, batch ${m.batch_no}`} back={{ label: "Catatan Racikan", href: `/stok/racik/${id}` }} />
      {gone || m.unfit ? <BlockedState reason={gone ? "Racikan ini sudah habis" : "Racikan ini tidak boleh dipakai"} unblock="Buka racikan lain di Racik Persediaan" />
        : <PotLabels count={Math.ceil(Number(m.left))} label={{ clinic, branch: m.branch, item: m.item.name, batch: m.batch_no, made: dayOf(m.at), until: date(m.use_by), store: STORE_LABEL[m.storage] }} />}
    </>
  );
}
export default function LabelWadahPage(props: { params: Promise<{ id: string }> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={4} />}><Body {...props} /></Suspense></main>;
}
