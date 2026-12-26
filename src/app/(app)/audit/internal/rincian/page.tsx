// Rincian Audit (UX-53, PR-63, PR-72): the lists behind the month figures of Audit Internal, one list per kind.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { todayJakarta } from "../data";
import { AUDIT_DETAIL_PATH, AUDIT_DETAIL_TITLE } from "../labels";
import { loadAuditInternalPage } from "../server";
import { AuditInternalView } from "../view";

export const metadata: Metadata = { title: AUDIT_DETAIL_TITLE };

async function Body({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const res = await loadAuditInternalPage(await searchParams);
  if (res.kind === "redirect") redirect(res.to);
  // The picker offers a range of more than a year, which the reader refuses.
  if (res.kind === "not-found" && res.badPeriod) {
    return (
      <ListPage
        as="section"
        title={AUDIT_DETAIL_TITLE}
        state={{ kind: "filtered-empty", message: "Periode ini tidak dapat dipakai. Pilih paling lama satu tahun, sampai hari ini.", clearHref: AUDIT_DETAIL_PATH }}
      />
    );
  }
  if (res.kind === "not-found") notFound();
  if (res.kind === "forbidden") {
    return (
      <ListPage
        as="section"
        title={AUDIT_DETAIL_TITLE}
        state={{ kind: "permission", object: "audit internal", page: "/audit/internal", role: res.role }}
      />
    );
  }
  return <AuditInternalView data={res.data} header={res.header} today={todayJakarta()} />;
}

export default function AuditDetailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={6} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
