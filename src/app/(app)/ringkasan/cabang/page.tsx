// Ringkasan Cabang (UX-21, PR-33b; T-110): the route. The body, the role gate and the states are body.tsx / data.ts / load.ts; this file names the page, its metadata and the
// loading shell. A page.tsx is a route surface the isolation gate counts: its DEL-2 case is tests/isolation/cases/ringkasan-cabang.cases.ts. BranchSummaryView renders the page's <main>.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { requestContext } from "../../../../modules/org/context/store";
import { cabangBody, type SearchParams } from "./body";
import { ROUTE_FOR } from "./load";
import { BranchSummaryView } from "./view";

export const metadata: Metadata = { title: "Ringkasan Cabang — Clinic Dashboard" };

// The role routing (owner, admin_pusat) runs first, before the tenant transaction. It is a streamed (client) redirect: the (app) layout's
// Suspense has already committed the response (Next 16 streaming contract). cabangBody still applies every gate itself.
async function Body({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const rc = await requestContext({ activity: false }); // the layout and the body record the activity
  if (rc.kind === "redirect") redirect(rc.to);
  const to = rc.kind === "ok" ? ROUTE_FOR[rc.active.context.actingRole] : undefined;
  if (to) redirect(to);
  return cabangBody(searchParams);
}

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<BranchSummaryView state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
