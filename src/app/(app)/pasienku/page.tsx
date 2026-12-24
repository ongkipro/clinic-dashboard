// Pasienku (UX-35 BC home, PR-33d; T-112): the page. data.ts (the BC-only gate before the tenant transaction), load.ts (the core the isolation
// case and the PostgreSQL tests run), view.tsx (presentational). `/pasienku` is in nav.ts (BC tab 1).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DashboardSkeleton } from "../../../components/dashboard/skeleton";
import { ListPage } from "../../../components/templates/templates";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import { PASIENKU_LOADING } from "./cells";
import { loadPasienku } from "./data";
import { Pasienku } from "./view";

export const metadata: Metadata = { title: "Pasienku — Clinic Dashboard" };
const TITLE = "Pasienku";

async function Body() {
  const r = await loadPasienku();
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage title={TITLE} state={{ kind: "permission", object: "Pasienku", page: "/pasienku" }} />;
  if (r.kind === "no-branch") return <ListPage title={TITLE} state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
  return <Pasienku {...r.props} />;
}

export default function Page() {
  return (
    <>
      <Suspense fallback={<DashboardSkeleton as="main" title={TITLE} kpis={5} cells={PASIENKU_LOADING} />}>
        <Body />
      </Suspense>
      <WorklistRefresh />
    </>
  );
}
