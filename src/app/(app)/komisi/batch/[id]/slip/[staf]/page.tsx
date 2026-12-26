// The slip of one person of a paid batch (rulebook 71, 0278), for owner, finance and auditor. Everybody else reads their own under Saya › Komisi Saya.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../../../auth/policy";
import { ListPage } from "../../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../../components/ui/states";
import { BATCH_READERS, loadSlip } from "../../../../data";
import { SlipDocument } from "../../../../slip";

export const metadata: Metadata = { title: "Slip Komisi" };
type Props = { params: Promise<{ id: string; staf: string }> };

async function Body({ params }: Props) {
  const { id, staf } = await params;
  const d = await loadSlip(id, staf);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Slip Komisi" state={{ kind: "permission", object: "slip komisi staf lain", page: "/komisi", roles: [...BATCH_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") notFound();
  if (d.sheet && !d.sheet.apart) redirect(`/staf/bayaran/slip/${d.sheet.id}/${staf}`);
  return <SlipDocument s={d.s} back={{ label: "Batch Komisi", href: `/komisi/batch/${id}` }} />;
}

export default function SlipPage({ params }: Props) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></main>;
}
