// Buat Templat (UX-54; T-058): the first version of a new template of a kind the role edits.
import type { Metadata } from "next";
import Link from "next/link";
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
  if (d.kind !== "ok") return <><PageTitle title="Buat Templat" /><PermissionState object="templat dokumen" /></>;
  const kinds = kindsFor(d.role);
  const first = typeof q.jenis === "string" && kinds.includes(q.jenis) ? q.jenis : kinds[0];
  return (
    <>
      <Link href={`/templat/dokumen?jenis=${first}`} className="inline-flex min-h-[var(--target)] items-center justify-self-start text-[var(--tint)] no-underline">‹ Templat Dokumen</Link>
      <PageTitle title="Buat Templat" />
      <section aria-label="Templat baru" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
        <TemplateForm ctx={d.ctx} template={null} kinds={[first, ...kinds.filter((k) => k !== first)]} body="" paper="a4" kind={first} required={[]} allowed={[]} used={false} />
      </section>
    </>
  );
}

export default function BuatTemplatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    // Single-entity creation: the 760 px narrow container (DESIGN.md), as Buat Surat.
    <main className="mx-auto grid w-full max-w-[760px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={3} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
