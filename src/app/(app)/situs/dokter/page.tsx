// Persetujuan Dokter (PR-66, UX-50, DEC-130), a section of Situs Klinik: who agreed to appear on the clinic's public site. Owner, Admin Pusat
// (reads) and the facility head (their active branch) see the doctors; a doctor goes straight to their own consent.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable, UntilTier } from "../../../../components/templates/data-table";
import { FormSection } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { PageTitle } from "../../../../components/templates/templates";
import { EmptyState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadSitus } from "../data";
import { SitusFrame } from "../frame";
import { type DoctorRow, DOCTOR_CONSENT_READERS, loadDoctorConsents } from "./data";
import { doctorNote, siteNote, when } from "./labels";

export const metadata: Metadata = { title: "Persetujuan Dokter — Clinic Dashboard" };

const consent = (x: DoctorRow) =>
  x.active ? [`Disetujui ${when(x.active.grantedAt)}.`, doctorNote(x)].filter(Boolean).join(" ") : x.history[0]?.withdrawnAt ? `Ditarik ${when(x.history[0].withdrawnAt)}` : "Belum ada persetujuan";

async function Body() {
  const d = await loadDoctorConsents();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <><PageTitle title="Persetujuan Dokter" /><PermissionState object="persetujuan dokter" roles={DOCTOR_CONSENT_READERS} /></>;
  if (d.role === "doctor") redirect(`/situs/dokter/${d.self}`);
  const situs = await loadSitus(); // the same roles, for the frame
  if (situs.kind === "redirect") redirect(situs.to);
  if (situs.kind === "forbidden") return <><PageTitle title="Persetujuan Dokter" /><PermissionState object="persetujuan dokter" roles={DOCTOR_CONSENT_READERS} /></>;
  return (
    <SitusFrame d={situs} part="dokter" body="fill">
      {d.doctors.length === 0 ? <EmptyState message={d.role === "facility_head" ? "Belum ada dokter aktif di cabang ini." : "Belum ada dokter aktif."} /> : (
        <FormSection title="Persetujuan Dokter" description={`${d.doctors.length} dokter. ${siteNote(d.site) ?? "Hanya dokter yang setuju yang tampil di situs publik klinik."}`} stacked>
          <DataTable caption="Dokter" from="32em" rows={d.doctors} rowKey={(x) => x.staffId} columns={[
            { id: "nama", label: "Dokter", cell: (x) => <PersonCell name={x.name} role="Dokter" detail={<>{x.isDoctor ? "Dokter" : "Sudah bukan dokter aktif"}{x.active && <UntilTier at="t4">{`/dokter/${x.active.publicSlug}`}</UntilTier>}</>} href={`/situs/dokter/${x.staffId}`} /> },
            { id: "persetujuan", label: "Persetujuan", fill: true, cell: consent, off: (x) => !x.active },
            { id: "alamat", label: "Alamat halaman", at: "t4", cell: (x) => (x.active ? `/dokter/${x.active.publicSlug}` : "Belum ada"), off: (x) => !x.active },
            { id: "status", label: "Status", cell: (x) => <StatusBadge tone={x.active && x.isDoctor ? "success" : "neutral"}>{x.active && x.isDoctor ? "Setuju" : "Tidak tampil"}</StatusBadge> },
          ]} />
        </FormSection>
      )}
    </SitusFrame>
  );
}

export default function DoctorConsentsPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
