// Buat Templat (UX-54; T-058): the first version of a new template of a kind the role edits.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { loadNewTemplate } from "../../data";
import { TemplateForm } from "../../forms";
import { kindsFor } from "../../labels";

export const metadata: Metadata = { title: "Buat Templat — Clinic Dashboard" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadNewTemplate();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind !== "ok") return <PermissionState title="Buat Templat" object="templat dokumen" page="/pengaturan/dokumen" role={d.kind === "forbidden" ? d.role : undefined} />;
  const kinds = kindsFor(d.role);
  const first = typeof q.jenis === "string" && kinds.includes(q.jenis) ? q.jenis : kinds[0];
  return (
    <>
      <PageTitle title="Buat Templat" back={{ label: "Templat Dokumen", href: `/templat/dokumen?jenis=${first}` }} subtitle="Teks yang dipakai berulang. Data pasien dan klinik terisi sendiri saat dokumen dibuat." />
      <TemplateForm ctx={d.ctx} template={null} kinds={kinds} body="" paper="80mm" kind={first} used={false} />
    </>
  );
}

export default function BuatTemplatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={3} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
