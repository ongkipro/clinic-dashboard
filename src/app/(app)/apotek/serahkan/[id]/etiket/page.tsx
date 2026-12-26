// Cetak Etiket (GW-3): the labels of everything one patient still takes home, on the paper this device prints on, one sticker on each page.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { NoBranch } from "../../../../ruang/no-branch";
import { loadLabels } from "../../../data";
import { LabelSheetForm } from "../../../label-form";

const TITLE = "Cetak Etiket";
export const metadata: Metadata = { title: "Cetak Etiket" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await loadLabels(id);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "etiket", page: "/apotek/serahkan", role: r.role }} />;
  if (r.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (r.kind === "not-found") notFound();
  return (
    <>
      <PageTitle avatar title={r.patient} subtitle={TITLE} back={{ label: "Rincian Penyerahan", href: `/apotek/serahkan/${id}` }} />
      <LabelSheetForm ctx={r.ctx} items={r.items} />
    </>
  );
}

export default function EtiketPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body params={params} /></Suspense>
    </main>
  );
}
