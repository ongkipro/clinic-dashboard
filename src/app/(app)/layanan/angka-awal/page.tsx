// Angka Awal Klinis (0344; DECIDED-q-clinical C1, C2, C3, C5, C10, C13): the researched proposal of the clinical numbers of one branch, and the one confirmation by
// its responsible doctor that switches them on. Reached from the menu under Master Layanan, from the homes while something is open, and from a notification.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { clinicalValues } from "../../../../modules/treatment/adopt-values";
import { RefusedPage } from "../../katalog/page-parts";
import { ValuesForm } from "./form";

export const metadata: Metadata = { title: "Angka Awal Klinis" };
const TITLE = "Angka Awal Klinis";

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (c?.actingRole !== "facility_head") return <RefusedPage title={TITLE} object="angka awal klinis" roles={["facility_head"]} role={c?.actingRole} />;
  const v = c.activeBranchId ? await withTenantContext(await appPool(), c, clinicalValues).catch((e: unknown) => {
    console.error("angka-awal: reader failed", { error: e instanceof Error ? e.name : "unknown" });
    return null;
  }) : null;
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title={TITLE} subtitle={v ? `${v.branch}. Jarak perawatan, telepon pasien, dan kesiapan ruang tindakan.` : "Jarak perawatan, telepon pasien, dan kesiapan ruang tindakan."} back={{ label: "Master Layanan", href: "/layanan" }} />
      {v ? <ValuesForm key={v.branch} ctx={renderedContext(c)} v={v} />
        : c.activeBranchId ? <BlockedState reason="Angka klinis belum dapat dibaca" unblock="Muat ulang halaman" /> : <BlockedState reason="Belum ada cabang yang dipilih" unblock="Pilih cabang di bagian atas halaman" />}
    </main>
  );
}

export default function Page() {
  return <Suspense fallback={<LoadingList label="Memuat angka awal klinis" />}><Body /></Suspense>;
}
