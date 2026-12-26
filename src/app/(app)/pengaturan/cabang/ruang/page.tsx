// Ruang, Bed & Alat (19:69): the branch master's Ruang & Alat section of the active branch, or of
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
  if (d.kind === "forbidden") return <PengaturanRefused object="ruang dan alat" page="/pengaturan/cabang/ruang" role={d.role} />;
  // No branch yet: the list says so, and Tambah Cabang is there.
  redirect(d.id ? `/pengaturan/cabang/${d.id}?bagian=ruang` : "/pengaturan/cabang");
}

export default function Page() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Ruang, Bed & Alat" subtitle="Ruang, bed dan alat di setiap cabang." />
      <Suspense fallback={<LoadingList />}>
        <Body />
      </Suspense>
    </main>
  );
}
