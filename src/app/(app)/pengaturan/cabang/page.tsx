// Cabang (UX-2, PR-2, T-036): the branches the role may open, with a badge while the licence data
// (SET-46) is incomplete; Owner and Admin Pusat add a branch here.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { FormSection } from "../../../../components/templates/form-page";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { PageTitle, Row } from "../../../../components/templates/templates";
import { EmptyState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { licenceComplete } from "../../../../modules/org/branches/branches";
import { PengaturanFrame, PengaturanRefused } from "../frame";
import { loadBranches } from "./data";
import { NewBranchForm } from "./forms";
import { ABOUT, TZ_LABEL } from "./labels";

export const metadata: Metadata = { title: "Data Cabang — Clinic Dashboard" };

async function Body() {
  const p = await loadBranches();
  if (p.kind === "redirect") redirect(p.to);
  // "Data Cabang": the name SET-3 / SET-46 use for this page; "Cabang" is also the owner's branch-league tab.
  // The menu names no roles for this page; Jam Operasional has the same readers.
  if (p.kind === "forbidden") return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Data Cabang" subtitle={ABOUT} />
      <PengaturanRefused object="data cabang" page="/pengaturan/cabang/jam" role={p.role} />
    </main>
  );
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Data Cabang" subtitle={ABOUT} actionSlot={p.full ? <NewBranchForm ctx={p.ctx} /> : undefined} />
      <PengaturanFrame role={p.role as Role} active="data-cabang" body="fill">
        {p.branches.length === 0 ? <EmptyState message={p.full ? "Belum ada cabang. Mulai dengan Tambah Cabang." : "Belum ada cabang yang dapat Anda buka."} /> : (
          <FormSection stacked title="Daftar cabang" description={`Menampilkan ${p.branches.length} cabang`}>
            <div>
              <TableOrRows
                label="Daftar cabang"
                rows={p.branches}
                rowKey={(b) => b.id}
                columns={[
                  { id: "nama", label: "Cabang", cell: (b) => <ItemCell href={`/pengaturan/cabang/${b.id}`} name={b.name} code={b.code} /> },
                  { id: "alamat", label: "Alamat", cell: (b) => b.address ?? "Belum diisi", off: (b) => !b.address },
                  { id: "zona", label: "Zona waktu", cell: (b) => TZ_LABEL[b.timezone] },
                  { id: "izin", label: "Data izin", cell: (b) => (licenceComplete(b) ? <StatusBadge tone="success">Lengkap</StatusBadge> : <StatusBadge tone="warning">Belum lengkap</StatusBadge>) },
                ]}
                row={(b) => (
                  <Row key={b.id} href={`/pengaturan/cabang/${b.id}`} title={b.name} subtitle={[b.code, TZ_LABEL[b.timezone], b.address].filter(Boolean).join(" · ")}
                    badge={licenceComplete(b) ? undefined : <StatusBadge tone="warning">Data izin belum lengkap</StatusBadge>} />
                )}
              />
            </div>
          </FormSection>
        )}
      </PengaturanFrame>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<LoadingList label="Memuat cabang" />}>
      <Body />
    </Suspense>
  );
}
