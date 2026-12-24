// Ringkasan CS (UX-36, PR-33e; T-113): the route. The body, the role gate and the states are body.tsx / data.ts / load.ts; this file names the page, its metadata and the loading shell. Central CS only
// (the nav row "/ringkasan/cs"); a new page.tsx is a route surface the isolation gate counts: its DEL-2 case is tests/isolation/cases/ringkasan-cs.cases.ts.
import type { Metadata } from "next";
import { Suspense } from "react";
import { DashboardSkeleton } from "../../../../components/dashboard/skeleton";
import { Main } from "../../kasir/frame";
import { csBody, type SearchParams } from "./body";
import { CS_LOADING } from "./cells";

export const metadata: Metadata = { title: "Ringkasan CS — Clinic Dashboard" };

async function Body({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return csBody(searchParams);
}

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Main>
      <Suspense fallback={<DashboardSkeleton title="Ringkasan CS" strip tabs cells={CS_LOADING} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Main>
  );
}
