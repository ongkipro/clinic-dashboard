// My slip of a paid batch (rulebook 71, 0278): the reader's own only, whatever the address says (commission_slip).
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { loadMySlip } from "../../../../komisi/data";
import { SlipDocument } from "../../../../komisi/slip";

export const metadata: Metadata = { title: "Slip Komisi" };
type Props = { params: Promise<{ batch: string }> };

async function Body({ params }: Props) {
  const d = await loadMySlip((await params).batch);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Slip Komisi" state={{ kind: "permission", object: "komisi", page: "/saya/komisi", role: d.role }} />;
  if (d.kind !== "ok") notFound();
  if (d.sheet && !d.sheet.apart) redirect(`/saya/bayaran/${d.sheet.id}`);
  return <SlipDocument s={d.s} back={{ label: "Komisi Saya", href: "/saya/komisi" }} />;
}

export default function SlipSayaPage({ params }: Props) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></main>;
}
