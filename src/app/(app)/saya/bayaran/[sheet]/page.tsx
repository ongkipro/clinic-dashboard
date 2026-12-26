// My slip of a paid Rekap Bayaran (PF-2, 0500): the reader's own only, whatever the address says (pay_slip).
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { loadMyPaySlip } from "../../../staf/bayaran/data";
import { PaySlipDocument } from "../../../staf/bayaran/slip";

export const metadata: Metadata = { title: "Slip Bayaran" };
type Props = { params: Promise<{ sheet: string }> };

async function Body({ params }: Props) {
  const d = await loadMyPaySlip((await params).sheet);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Slip Bayaran" state={{ kind: "permission", object: "bayaran", page: "/saya/bayaran", role: d.role }} />;
  if (d.kind !== "ok") notFound();
  return <PaySlipDocument x={d.x} back={{ label: "Bayaran Saya", href: "/saya/bayaran" }} />;
}

export default function SlipSayaPage({ params }: Props) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></main>;
}
