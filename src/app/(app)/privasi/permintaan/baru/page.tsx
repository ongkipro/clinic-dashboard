// Catat Permintaan (UX-30 ▸ Permintaan, PR-50): the form that logs a patient's data request, for the same privacy officers as the list
// (the list reader refuses everybody else; dsr_log decides again).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { loadDsrList } from "../data";
import { LogDsrForm } from "../forms";
import { LIST } from "../view";

export const metadata: Metadata = { title: "Catat Permintaan Data — Clinic Dashboard" };
const TITLE = "Catat Permintaan Data";

async function Body() {
  const loaded = await loadDsrList();
  if (loaded.kind === "redirect") redirect(loaded.to);
  if (loaded.kind === "forbidden") return <><PageTitle title={TITLE} /><PermissionState object="permintaan data pasien" roles={["owner", "admin_pusat"]} role={loaded.role} /></>;
  return <><PageTitle title={TITLE} subtitle="Catat permintaan pasien atas datanya. Batas menjawabnya 3×24 jam." back={LIST} /><LogDsrForm ctx={loaded.ctx} /></>;
}

export default function Page() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={LIST} /><LoadingList label="Memuat formulir" /></>}>
        <Body />
      </Suspense>
    </main>
  );
}
