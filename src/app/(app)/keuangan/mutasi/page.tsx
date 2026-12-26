// Mutasi Pembayaran page (UX-22 ▸ Mutasi, 19 §2.11, PR-33f).
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { todayJakarta } from "./data";
import { MUTASI_SUBTITLE, MUTASI_TITLE } from "./labels";
import { loadMutasiPage } from "./server";
import { MutasiView } from "./view";

export const metadata: Metadata = { title: MUTASI_TITLE };

async function Body({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const res = await loadMutasiPage(sp);
  if (res.kind === "redirect") redirect(res.to);
  if (res.kind === "not-found") notFound();
  if (res.kind === "forbidden") {
    return <ListPage as="section" title={MUTASI_TITLE} state={{ kind: "permission", object: "mutasi pembayaran", page: "/keuangan/mutasi", role: res.role }} />;
  }
  return <MutasiView data={res.data} today={todayJakarta()} hal={sp.hal} cair={sp.cair} narrow={res.narrow} elsewhere={res.elsewhere} settlement={{ ctx: res.ctx, desk: res.desk, clearing: res.clearing }} />;
}

export default function MutasiPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={MUTASI_TITLE} subtitle={MUTASI_SUBTITLE} state={{ kind: "loading" }} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
