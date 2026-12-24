// Staf without an open staff member (UX-3): the list is @daftar/page.tsx. Here, beside it from t4, the place of the staff member with the
// credential states of the clinical staff and their counts (the same choice as the filter of Kredensial).
import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionCard } from "../../../components/dashboard/section-card";
import { ChooseRecord } from "../../../components/templates/choose-record";
import { PaneList } from "../../../components/templates/rows";
import { completeSet, credentialStatus } from "../../../modules/org/licences/licences";
import { loadStaffPage, permitBranches } from "../../../modules/org/staff/page-data";
import { matches, STATUS_FILTERS } from "./status-filter";

export const metadata: Metadata = { title: "Staf" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Credentials({ searchParams }: Props) {
  const q = await searchParams;
  const p = await loadStaffPage().catch(() => null); // the same read as the list, which says that it failed
  if (p?.kind !== "ok" || p.clinical.length === 0) return null;
  const states = p.clinical.map((s) => {
    const own = p.credentials.filter((c) => c.staffId === s.staffId);
    return { st: credentialStatus(own, p.today), complete: completeSet(own, p.today, permitBranches(s, p.branches.map((b) => b.id))) };
  });
  const chosen = q.segmen === "kredensial" ? (STATUS_FILTERS.find((x) => x.key === q.status) ?? STATUS_FILTERS[0]).key : null;
  return (
    <SectionCard id="status-izin" title="Kredensial staf klinis" description="Dicatat Owner atau Admin Pusat, diperiksa Penanggung Jawab Klinik.">
      <PaneList label="Status kredensial staf klinis" items={STATUS_FILTERS.map((x) => ({ ...x, n: states.filter((r) => matches(x.key, r)).length })).filter((x) => x.n > 0 || x.key === chosen).map((x) => ({
        key: x.key,
        href: `/staf?segmen=kredensial${x.key === "semua" ? "" : `&status=${x.key}`}`,
        title: x.label,
        note: `${x.n} orang`,
        current: x.key === chosen,
      }))} />
    </SectionCard>
  );
}

export default function StafPage(props: Props) {
  return (
    <ChooseRecord title="Pilih staf" text="Peran, cabang, izin, dan perangkat yang sedang masuk muncul di sini.">
      <Suspense fallback={null}><Credentials {...props} /></Suspense>
    </ChooseRecord>
  );
}
