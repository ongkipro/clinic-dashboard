// Jarak Perawatan of one service (rulebook 116 to 124, 0258): its own page, for the responsible doctor (facility head). Reached from Master Layanan > Klinis.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { RefusedPage } from "../../../katalog/page-parts";
import { loadService } from "../../data";
import { loadRule } from "../../interval-section";
import { IntervalForm } from "./form";
import { SUGGESTIONS } from "./suggestions";

export const metadata: Metadata = { title: "Jarak Perawatan — Clinic Dashboard" };
const TITLE = "Jarak Perawatan";

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = await loadService(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "not-found") notFound();
  if (p.kind === "forbidden" || p.role !== "facility_head") return <RefusedPage title={TITLE} object="pengisian jarak perawatan" roles={["facility_head"]} role={p.role} />;
  const v = p.versions.find((x) => x.state === "active") ?? p.versions[0];
  const d = await loadRule(id);
  const back = `/layanan/${id}?tab=klinis`;
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title={TITLE} subtitle={v?.name ?? p.item.code} back={{ label: v?.name ?? p.item.code, href: back }} />
      {d ? <IntervalForm ctx={p.ctx} item={id} today={d.today} newest={d.rows[0] ?? null} seen={d.rows[0]?.id ?? ""} suggestions={SUGGESTIONS[v?.category ?? ""] ?? []} back={back} />
        : <BlockedState reason="Angka layanan ini belum dapat dibaca" unblock="Muat ulang halaman" />}
    </main>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<LoadingList label="Memuat jarak perawatan" />}><Body params={params} /></Suspense>;
}
