// Jam Operasional & Libur (19:68, SET-2): the branch master's Jam section of the active branch, or of
// the first allowed branch on Semua Cabang (T-036 plan r1 P2-2).
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { PengaturanRefused } from "../../frame";
import { defaultBranch } from "../data";

async function Body() {
  const d = await defaultBranch();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PengaturanRefused object="jam operasional" page="/pengaturan/cabang/jam" role={d.role} />;
  // No branch yet: the list says so, and Tambah Cabang is there.
  redirect(d.id ? `/pengaturan/cabang/${d.id}?bagian=jam` : "/pengaturan/cabang");
}

export default function Page() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Jam Operasional & Libur" subtitle="Jam buka setiap cabang dan hari liburnya." />
      <Suspense fallback={<LoadingList />}>
        <Body />
      </Suspense>
    </main>
  );
}
