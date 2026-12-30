// Ringkasan Owner (UX-20, 19 §2.1, PR-33a; Hybrid shadcn/ui Admin Dashboard).
import { Download, Send } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DashboardSkeleton } from "../../../../components/dashboard/skeleton";
import { ListPage } from "../../../../components/templates/templates";
import { OWNER_LOADING } from "./cells";
import { leagueHref } from "./compose";
import { loadGoLive, loadSetup, loadSummary } from "./data";
import { goLiveRows } from "./go-live";
import { periodTabs } from "./period";
import { OwnerSummary } from "./view";

export const metadata: Metadata = { title: "Ringkasan Owner" };
const TITLE = "Ringkasan Owner"; // the menu label and 19:32 page name (F1-24)
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

async function Body({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const q = { periode: one(sp.periode), cabang: one(sp.cabang) };
  const r = await loadSummary(q);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "not-found") notFound();
  if (r.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "ringkasan owner", page: "/ringkasan/owner" }} />;
  // GAP-17: the clinic-wide setup card on the consolidated view only (a branch filter shows that branch's figures).
  // N07: before the clinic is live, the ordered go-live list takes the facts it covers; the card keeps the others.
  const [facts, open] = r.scope.filtered ? [undefined, null] : await Promise.all([loadSetup(), loadGoLive()]);
  const goLive = facts && open && goLiveRows(open.codes, open.branches, facts, open.papers);
  const keep = r.scope.filtered && q.cabang ? `&cabang=${q.cabang}` : "";
  // F1-14 (actions part, 19:46): Buka Persetujuan, only while something waits there (UX-5; the number stands in the menu and in "Perlu ditangani"); Rekap Harian (MF-3): the day as a text to send; both in the owner's menu. Ekspor
  // (HYG-AUDIT-49) is the sales report's CSV (Laporan › Unduh, owner and finance, audited) for the same window and branch: a plain download
  // link, never prefetched (the route writes an export audit row).
  const sales = `/laporan/unduh/penjualan?${new URLSearchParams({ dari: r.periods.cur.from, sampai: r.periods.cur.to, ...(r.scope.filtered && q.cabang ? { cabang: q.cabang } : {}) })}`;
  const waiting = r.data.attention.some((a) => a.key === "persetujuan" && ("state" in a || a.count > 0));
  return (
    <OwnerSummary
      as="section"
      title={TITLE}
      primary={waiting ? { label: "Buka Persetujuan", href: "/persetujuan" } : undefined}
      actions={[{ label: "Ekspor", href: sales, icon: Download, download: true }, { label: "Rekap Harian", href: `/kasir/rekap${r.scope.filtered && q.cabang ? `?cabang=${q.cabang}` : ""}`, icon: Send }]}
      scope={r.scope}
      period={{ label: r.periods.label, basis: r.periods.basis, previousLabel: r.periods.previousLabel, comparison: r.periods.comparison, whole: r.periods.whole }}
      leagueHref={leagueHref(r.periods.kind)}
      league={r.league}
      filters={periodTabs(r.periods.kind, (k) => `/ringkasan/owner?periode=${k}${keep}`)}
      state={{ kind: "ready", data: r.data }}
      setup={goLive ? goLive.rest : facts}
      goLive={goLive?.rows}
      target={r.target}
    />
  );
}

export default function RingkasanOwnerPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="mx-auto grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<DashboardSkeleton title={TITLE} cells={OWNER_LOADING} strip foot />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
