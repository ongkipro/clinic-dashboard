// Usul Permintaan (UX-27, 17:122, 17:137, PR-45; T-056): a clinical request for one of today's open visits at the
// branch that has an examination and an active plan (`?visit=` preselects it, `?jenis=ubah` starts on Ubah Rencana; the room and exam-sheet entries link
// here later). BC, doctor, nurse, therapist; a BC never sets a dose.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { HariTenangScene } from "../../../../components/art/scenes";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { NoBranch } from "../../ruang/no-branch";
import type { Role } from "../../../../auth/policy";
import { loadNew } from "../data";
import { PROPOSERS } from "../labels";
import { NewRequestForm } from "../forms";

export const metadata: Metadata = { title: "Usul Permintaan" };

const BACK = { label: "Permintaan Klinis", href: "/permintaan" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const visit = typeof q.visit === "string" ? q.visit : null;
  const d = await loadNew(visit);
  const start = q.jenis === "ubah" ? "plan_change" as const : undefined; // Pendampingan › Minta Dokter Ubah Rencana (17:120)
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Usul Permintaan" back={BACK} state={{ kind: "permission", object: "usul permintaan klinis", page: "/permintaan", roles: [...PROPOSERS] as Role[], role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title="Usul Permintaan" />;
  const plans = d.options.visits.flatMap((v) => v.plans.map((p) => ({ visit_id: v.visit_id, plan_id: p.plan_id, label: `${v.patient_name} · ${v.patient_mrn} · ${p.title}`, items: p.items })));
  const preset = visit ? plans.find((p) => p.visit_id === visit)?.plan_id ?? null : null;
  if (plans.length === 0) {
    return <ListPage as="section" title="Usul Permintaan" back={BACK} state={{ kind: "empty", message: `Belum ada pasien hari ini di ${d.options.branch_name} dengan pemeriksaan dan rencana tindakan aktif.`, art: <HariTenangScene /> }} />;
  }
  return (
    <>
      <PageTitle title="Usul Permintaan" back={BACK} subtitle={`Usulkan tindakan tambahan atau perubahan rencana untuk pasien hari ini di ${d.options.branch_name}.`} />
      {visit && !preset && <p role="status" className="m-0 text-sm text-warning">Pasien yang tadi dibuka belum punya rencana tindakan aktif. Pilih pasien lain, atau minta dokter membuat rencananya.</p>}
      <NewRequestForm ctx={d.ctx} plans={plans} catalog={d.options.catalog} away={d.away} preset={preset} start={start} canDose={d.options.role !== "bc"} decider={["doctor", "facility_head"].includes(d.options.role)} />
    </>
  );
}

export default function UsulPermintaanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Usul Permintaan" back={BACK} /><LoadingList rows={3} /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
