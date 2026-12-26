// Kepatuhan ▸ Dokumen Cabang ▸ Catat (N07): one paper of one branch, chosen in the list (?cabang, ?jenis; ?ganti the paper of an open kind that is renewed, whose name stays). Owner, Admin Pusat.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList, PermissionState } from "../../../../../components/ui/states";
import { isOpenKind, isPaperKind } from "../../../../../modules/compliance/paper-kinds";
import { loadPapers, PAPER_READERS } from "../data";
import { PaperForm } from "./form";

export const metadata: Metadata = { title: "Catat Dokumen Cabang" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const BACK = { label: "Dokumen Cabang", href: "/kepatuhan/dokumen" };

async function Body({ searchParams }: Props) {
  const { cabang, jenis, ganti } = await searchParams;
  const p = await loadPapers();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState title="Catat Dokumen Cabang" object="dokumen cabang" roles={PAPER_READERS} role={p.role} />;
  if (!p.canRecord) {
    return (
      <>
        <PageTitle title="Catat Dokumen Cabang" back={BACK} />
        <BlockedState reason="Peran Anda hanya bisa melihat dokumen cabang" unblock="Minta Owner atau Admin Pusat mencatatnya" link={{ label: "Buka Dokumen Cabang", href: BACK.href }} />
      </>
    );
  }
  const branch = p.branches.find((b) => b.id === cabang);
  if (!branch || !isPaperKind(jenis)) notFound();
  // An open kind is renewed by name. The paper may be replaced already: by this very form (its save reads the page again, and the answer must
  // stay on it) or by somebody else; the form then renews the one that counts now.
  const asked = p.papers.find((x) => x.id === ganti && x.branchId === branch.id && x.kind === jenis);
  const before = p.papers.find((x) => x.branchId === branch.id && x.kind === jenis && x.current && (!isOpenKind(jenis) || (asked !== undefined && x.title?.toLowerCase() === asked.title?.toLowerCase())));
  if (ganti !== undefined && !before) notFound(); // not this branch's
  return (
    <>
      <PageTitle title={before ? "Perbarui Dokumen Cabang" : "Catat Dokumen Cabang"} back={BACK} subtitle={branch.name} />
      <PaperForm branch={branch} kind={jenis} before={before && { issuer: before.issuer, documentDate: before.documentDate, title: before.title, private: before.private }} ctx={p.ctx} />
    </>
  );
}

export default function CatatDokumenPage(props: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}>
        <Body {...props} />
      </Suspense>
    </main>
  );
}
