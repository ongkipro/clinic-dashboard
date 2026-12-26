// Ringkasan Shift (UX-6 shift summary, PR-33c; T-111): the page. data.ts (role gate before the tenant transaction), load.ts (the core the
// isolation case runs), view.tsx (presentational). The shell is the Kasir's own (read-only import). The owner picks a
// branch with ?cabang= in the page header, also when the branch has no open shift (the empty state).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DashboardSkeleton } from "../../../../components/dashboard/skeleton";
import { ListPage } from "../../../../components/templates/templates";
import { Main } from "../../kasir/frame";
import { SHIFT_LOADING } from "./cells";
import { AskBranch } from "../../pembelian/frame";
import { loadShiftSummary } from "./data";
import { PATH, READERS } from "./load";
import { ShiftSummary } from "./view";

export const metadata: Metadata = { title: "Ringkasan Shift · Hari Ini" };
type Q = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const TITLE = "Ringkasan Shift";

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const sp = await searchParams;
  const r = await loadShiftSummary({ cabang: one(sp.cabang), shift: one(sp.shift) });
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "ringkasan shift", roles: READERS }} />;
  if (r.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
  if (r.kind === "not-found") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Shift tidak ditemukan di cabang ini.", action: "Kembali ke Hari Ini", actionHref: "/hari-ini" }} />;
  if (r.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={r.branches} path="/hari-ini/ringkasan" ask="Cabang mana yang ingin dilihat?" about="Shift kasir dibuka per cabang." /></ListPage>;
  const tabs = r.branches.length < 2 ? [] : r.branches.map((b) => ({ label: b.name, href: `${PATH}?cabang=${b.id}`, active: b.id === r.branchId }));
  return <ShiftSummary as="section" {...r.props} tabs={tabs} back={`/hari-ini?tampilan=semua&cabang=${r.branchId}`} />;
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <Main>
      <Suspense fallback={<DashboardSkeleton title={TITLE} kpis={5} cells={SHIFT_LOADING} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Main>
  );
}
