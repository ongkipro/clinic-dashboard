// The slip of one person of a paid sheet (PF-2), for Owner, finance and auditor. Everybody else reads their own under Saya › Bayaran Saya.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../../../auth/policy";
import { ListPage } from "../../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../../components/ui/states";
import { loadPaySlip } from "../../../data";
import { READERS } from "../../../labels";
import { PaySlipDocument } from "../../../slip";

export const metadata: Metadata = { title: "Slip Bayaran" };
type Props = { params: Promise<{ sheet: string; staf: string }> };

async function Body({ params }: Props) {
  const { sheet, staf } = await params;
  const d = await loadPaySlip(sheet, staf);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Slip Bayaran" state={{ kind: "permission", object: "slip bayaran staf lain", page: "/staf/bayaran", roles: [...READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") notFound();
  return <PaySlipDocument x={d.x} back={{ label: "Rekap Bayaran", href: `/staf/bayaran?bulan=${d.x.s.period}` }} />;
}

export default function SlipBayaranPage({ params }: Props) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></main>;
}
