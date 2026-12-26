// Saya › Tagihan Server › Cetak (AU-growth-vendor-14, 0604): one KlinikMu bill of this clinic as an A4 paper for the bookkeeping. Roles of the bill list; the bill of another clinic is not found.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { billTitle, ServerBill } from "../../../../../../components/print/server-bill";
import { ListPage } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { printedAt } from "../../../../privasi/head";
import { loadServerBill } from "../../data";

export const metadata: Metadata = { title: "Cetak Tagihan Server" };
const PAGE = "/saya/tagihan-server";

async function Body({ params }: { params: Promise<{ invoice: string }> }) {
  const r = await loadServerBill((await params).invoice);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title="Tagihan Server" state={{ kind: "permission", object: "tagihan server", page: PAGE }} />;
  if (r.kind === "missing") notFound();
  return (
    <ListPage as="section" title={billTitle(r.bill)} subtitle="Untuk pembukuan klinik." state={{ kind: "rows" }} back={{ label: "Tagihan Server", href: PAGE }} actionSlot={<PrintButton />}>
      <ServerBill bill={r.bill} printedBy={r.by} printedAt={printedAt()} />
    </ListPage>
  );
}

export default function Page({ params }: { params: Promise<{ invoice: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat tagihan" />}><Body params={params} /></Suspense>
    </main>
  );
}
