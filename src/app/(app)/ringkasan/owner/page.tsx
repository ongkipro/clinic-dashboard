// Ringkasan Owner (UX-20, 19 §2.1, PR-33a; Hybrid shadcn/ui Admin Dashboard).
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { leagueHref } from "./compose";
import { loadSetup, loadSummary } from "./data";
import { OwnerSummary } from "./view";

export const metadata: Metadata = { title: "Ringkasan Owner — Clinic Dashboard" };
const TITLE = "Ringkasan Owner"; // the menu label and 19:32 page name (F1-24)
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

async function Body({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const q = { periode: one(sp.periode), cabang: one(sp.cabang) };
  const r = await loadSummary(q);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "not-found") notFound();
  if (r.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "ringkasan owner" }} />;
  // GAP-17: the clinic-wide setup card on the consolidated view only (a branch filter shows that branch's figures).
  const setup = r.scope.filtered ? undefined : await loadSetup();
  const bulan = r.periods.kind === "bulan";
  const keep = r.scope.filtered && q.cabang ? `&cabang=${q.cabang}` : "";
  // F1-14 (actions part, 19:46): Setujui → Persetujuan; Kirim Ringkasan → Kirim Laporan Terjadwal; both in the owner's menu. Ekspor
  // (HYG-AUDIT-49) is the sales report's CSV (Laporan › Unduh, owner and finance, audited) for the same window and branch: a plain download
  // link, never prefetched (the route writes an export audit row).
  const sales = `/laporan/unduh/penjualan?${new URLSearchParams({ dari: r.periods.cur.from, sampai: r.periods.cur.to, ...(r.scope.filtered && q.cabang ? { cabang: q.cabang } : {}) })}`;
  return (
    <OwnerSummary
      as="section"
      title={TITLE}
      actions={[{ label: "Setujui", href: "/persetujuan" }, { label: "Ekspor", href: sales, download: true }, { label: "Kirim Ringkasan", href: "/laporan/terjadwal" }]}
      scope={r.scope}
      period={{ label: r.periods.label, basis: r.periods.basis, previousLabel: r.periods.previousLabel }}
      leagueHref={leagueHref(r.periods.kind)}
      league={r.league}
      filters={[
        { label: "Minggu ini", href: `/ringkasan/owner?periode=minggu${keep}`, active: !bulan },
        { label: "Bulan ini", href: `/ringkasan/owner?periode=bulan${keep}`, active: bulan },
      ]}
      state={{ kind: "ready", data: r.data }}
      setup={setup}
    />
  );
}

export default function RingkasanOwnerPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={6} label="Memuat ringkasan" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
