// Program Member › Buat Level (MF-5). The owner only.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { EmptyState, LoadingList, PermissionState } from "../../../../../components/ui/states";
import { loadLevels } from "../data";
import { LevelForm } from "../forms";

export const metadata: Metadata = { title: "Buat Level Member" };

async function Body() {
  const d = await loadLevels(["owner"]);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Buat Level Member" object="Buat Level Member" page="/katalog/member" role={d.role} />;
  return (
    <>
      <PageTitle title="Buat Level Member" back={{ label: "Program Member", href: "/katalog/member" }} subtitle="Program member mulai berjalan setelah level pertama disimpan." />
      {d.treatments.length === 0 ? <EmptyState message="Level member butuh minimal satu tindakan yang aktif di Master Layanan." /> : <LevelForm ctx={d.ctx} treatments={d.treatments} />}
    </>
  );
}

export default function BuatLevelPage() {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={4} />}><Body /></Suspense></main>;
}
