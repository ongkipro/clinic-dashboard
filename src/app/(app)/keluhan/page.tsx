// Keluhan without an open complaint (UX-28): the list is @daftar/page.tsx. Here, beside it from t4, the place of the complaint with what waits:
// the kinds the role handles and those past their target, the same choices as in the list.
import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionCard } from "../../../components/dashboard/section-card";
import { ChooseRecord } from "../../../components/templates/choose-record";
import { PaneList } from "../../../components/templates/rows";
import { loadList } from "./data";
import { KIND_LABEL, TABS } from "./labels";

export const metadata: Metadata = { title: "Keluhan — Clinic Dashboard" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Waiting({ searchParams }: Props) {
  const q = await searchParams;
  const d = await loadList(null).catch(() => null); // the same read as the list, which says that it failed
  const kinds = d?.kind === "ok" ? TABS[d.role] ?? [] : [];
  if (d?.kind !== "ok" || kinds.length === 0) return null;
  const open = d.list.tasks.filter((t) => t.state !== "resolved");
  const seg = kinds.find((k) => k === q.tab) ?? kinds[0];
  const late = q.lewat === "1";
  return (
    <SectionCard id="keluhan-terbuka" title="Keluhan terbuka">
      <PaneList label="Keluhan terbuka" items={kinds.flatMap((k) => {
        const of = open.filter((t) => t.kind === k);
        const past = of.filter((t) => t.overdue).length;
        return [
          { key: k, href: `/keluhan?tab=${k}`, title: `Keluhan ${KIND_LABEL[k].toLowerCase()}`, note: `${of.length} terbuka`, current: k === seg && !late },
          ...(past > 0 ? [{ key: `${k}-lewat`, href: `/keluhan?tab=${k}&lewat=1`, title: `Keluhan ${KIND_LABEL[k].toLowerCase()} lewat target`, note: `${past} lewat target respons`, current: k === seg && late }] : []),
        ];
      })} />
    </SectionCard>
  );
}

export default function KeluhanPage(props: Props) {
  return (
    <ChooseRecord title="Pilih keluhan" text="Isi keluhan dan penanganannya muncul di sini.">
      <Suspense fallback={null}><Waiting {...props} /></Suspense>
    </ChooseRecord>
  );
}
