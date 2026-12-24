// UX-1 / UX-41 ▸ Impor Data Awal page (PR-85, DATA-58, ARCH-10; T-128).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { loadImportWorkspace } from "./data";
import { ImportWorkspaceView } from "./view";

export const metadata: Metadata = { title: "Impor Pasien — Clinic Dashboard" };

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Impor Pasien" subtitle="Masukkan data awal dari sistem lama: uji coba, setujui, lalu terapkan." />
      {children}
    </main>
  );
}

async function Body() {
  const loaded = await loadImportWorkspace();
  if (loaded.kind === "redirect") redirect(loaded.to);
  if (loaded.kind === "forbidden") return <ListPage title="Impor Pasien" state={{ kind: "permission", object: "impor pasien", page: "/pasien/impor" }} />;
  return (
    <Shell>
      <ImportWorkspaceView
        ctx={loaded.ctx}
        gateBlockers={loaded.gateBlockers}
        batches={loaded.batches}
        branches={loaded.branches}
        syntheticOnly={loaded.syntheticOnly}
      />
    </Shell>
  );
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <Shell>
          <LoadingList label="Memuat ruang kerja impor data awal" />
        </Shell>
      }
    >
      <Body />
    </Suspense>
  );
}
