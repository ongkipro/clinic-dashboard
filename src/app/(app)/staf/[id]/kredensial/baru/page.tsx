// Staf ▸ Tambah Kredensial (UX-3, PR-73; N07): one permit of one staff member, or the renewal of the permit named in ?ganti. Owner, Admin Pusat.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../../auth/policy";
import { PageTitle } from "../../../../../../components/templates/templates";
import { BlockedState, LoadingList, PermissionState, SuccessNotice } from "../../../../../../components/ui/states";
import type { Credential } from "../../../../../../modules/org/licences/licences";
import { loadStaffDetail, STAFF_READERS } from "../../../../../../modules/org/staff/page-data";
import { KIND_LABEL } from "../../../kredensial-labels";
import { type OldCredential, RecordCredentialForm } from "../forms";

export const metadata: Metadata = { title: "Tambah Kredensial" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { ganti } = await searchParams;
  const d = await loadStaffDetail(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <PermissionState title="Tambah Kredensial" object="data staf" roles={STAFF_READERS as Role[]} />;
  const name = d.staff.name;
  const back = { label: name, href: `/staf/${d.staff.staffId}?bagian=izin` };
  const open = { label: "Buka Data Staf", href: back.href };
  if (!d.canRecord || !d.clinical) {
    return (
      <>
        <PageTitle title="Tambah Kredensial" back={back} />
        <BlockedState reason={!d.clinical ? "Staf ini tidak memegang peran klinis" : !d.staff.active ? "Keanggotaan staf ini sudah berakhir" : "Anda tidak dapat mencatat izin staf"}
          unblock={!d.clinical ? "Beri peran klinis di halaman staf lebih dulu" : !d.staff.active ? "Undang staf ini lagi lebih dulu" : "Minta Owner atau Admin Pusat mencatatnya"} link={open} />
      </>
    );
  }
  const branches = d.branches.filter((b) => d.clinicalBranchIds.includes(b.id));
  const branchName = new Map(d.branches.map((b) => [b.id, b.name]));
  const old = (c: Credential): OldCredential => ({
    id: c.id, kind: c.kind, profession: c.profession, issuer: c.issuer, scope: c.scope, branchId: c.branchId,
    label: [`${KIND_LABEL[c.kind]} ${c.number}`, c.branchId && (branchName.get(c.branchId) ?? "cabang lain")].filter(Boolean).join(", "),
  });
  const replaceable = d.credentials.filter((c) => !c.superseded && !c.replaced && c.state !== "rejected").map(old);
  const renewed = typeof ganti === "string" ? replaceable.find((r) => r.id === ganti) : undefined;
  if (typeof ganti === "string" && !renewed) {
    // Saving the renewal renders this page again with the old permit already replaced, so it confirms the save instead of refusing it.
    const waiting = d.credentials.find((c) => c.state === "pending" && c.replaces === ganti);
    if (waiting) {
      return (
        <>
          <PageTitle title={`Perpanjang ${KIND_LABEL[waiting.kind]}`} back={back} />
          <SuccessNotice message={`${KIND_LABEL[waiting.kind]} ${waiting.number} sudah dicatat dan menunggu pemeriksaan.`} />
        </>
      );
    }
    return (
      <>
        <PageTitle title="Perpanjang Kredensial" back={back} />
        <BlockedState reason="Izin lama ini tidak bisa diperpanjang lagi" unblock="Izin ini sudah punya pengganti atau sudah ditolak. Buka halaman staf untuk melihat yang terbaru" link={open} />
      </>
    );
  }
  // The first choice of Profesi follows the staff member's role; any other stays selectable.
  const holds = (role: Role) => d.staff.roles.some((r) => r.role === role);
  const profession = holds("doctor") || holds("facility_head") ? "dokter" : holds("pharmacist") ? "apoteker" : holds("nurse") ? "perawat" : holds("therapist") ? "terapis" : "tenaga_kesehatan_lain";
  return (
    <>
      <PageTitle title={renewed ? `Perpanjang ${KIND_LABEL[renewed.kind]}` : "Tambah Kredensial"} back={back} subtitle="Catat surat izin staf ini. Setelah diperiksa, izinnya mulai berlaku." />
      <RecordCredentialForm key={renewed?.id ?? "baru"} staffId={d.staff.staffId} branches={branches} old={renewed} profession={profession} therapist={holds("therapist")} replaceable={replaceable} ctx={d.ctx} />
    </>
  );
}

export default function TambahKredensialPage(props: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}>
        <Body {...props} />
      </Suspense>
    </main>
  );
}
