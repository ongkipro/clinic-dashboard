// Rekap Hari Ini (0366): what each person did with the leads today, as counts to read or to send on (Salin Teks). CS and BC see their own row, a
// manager the own branch, the owner everyone (lead_day_recap). By name and without a total per person: a report, not a ranking. No lead is named.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { BeresScene } from "../../../../components/art/scenes";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { UntilTier } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { CopyText } from "../../../../components/ui/copy-text";
import { Disclosure } from "../../../../components/ui/disclosure";
import type { LeadRecap } from "../../../../modules/crm/leads/leads";
import { loadRecap, RECAP_READERS } from "../data";
import { dayText } from "../labels";
import { COUNTS, noWork, recapText } from "./text";

export const metadata: Metadata = { title: "Rekap Hari Ini" };
const TITLE = "Rekap Hari Ini";
type Person = LeadRecap["people"][number];
// How the calls went; until the page has room these stand under the name.
const LATER = new Set<string>(["answered", "no_answer", "call_again"]);

async function Body() {
  const d = await loadRecap();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage title={TITLE} state={{ kind: "permission", object: "rekap lead", roles: [...RECAP_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage title={TITLE} state={{ kind: "error", message: "Rekap belum bisa dimuat.", retryHref: "/lead/rekap" }} />;
  const r = d.d;
  const own = r.role === "central_cs" || r.role === "bc";
  return (
    <ListPage title={TITLE}
      subtitle={`${dayText(r.day)}. ${own ? "Pekerjaan Anda dengan lead hari ini." : r.role === "manager" ? `Pekerjaan tim dengan lead ${r.branch_name ?? "cabang Anda"} hari ini.` : "Pekerjaan tim dengan lead di semua cabang hari ini."}`}
      state={noWork(r) ? { kind: "empty", art: <BeresScene />, message: "Belum ada lead yang dikerjakan hari ini.", action: "Buka Daftar Lead", actionHref: "/lead" } : { kind: "rows" }}>
      <SectionCard id="per-orang" title="Per orang">
        <TableOrRows<Person> from="48em" label="Rekap lead per orang" rows={r.people} rowKey={(p) => p.staff_id}
          columns={[{ id: "nama", label: "Nama", fill: true, cell: (p) => <ItemCell name={p.name} code={<UntilTier at="t4">{COUNTS.filter(([k]) => LATER.has(k)).map(([k, label]) => `${label} ${p[k]}`).join(" · ")}</UntilTier>} /> },
            ...COUNTS.map(([k, label]) => ({ id: k, label, numeric: true, at: LATER.has(k) ? "t4" as const : undefined, cell: (p: Person) => String(p[k]) }))]}
          row={(p) => <WorkRow key={p.staff_id} person staffId={p.staff_id} name={p.name} detail={COUNTS.map(([k, label]) => `${label} ${p[k]}`).join(" · ")} />} />
      </SectionCard>
      <SectionCard id="kirim-rekap" title="Kirim rekap" description="Salin lalu tempel di grup kerja. Isinya angka saja, tanpa nama calon pasien.">
        <CopyText name="rekap" text={recapText(r, dayText(r.day))} />
        <Disclosure summary="Lihat teksnya"><p className="m-0 whitespace-pre-line pt-1 text-sm [overflow-wrap:anywhere]">{recapText(r, dayText(r.day))}</p></Disclosure>
      </SectionCard>
    </ListPage>
  );
}

export default function RekapLeadPage() {
  return <Suspense fallback={<ListPage title={TITLE} state={{ kind: "loading" }} />}><Body /></Suspense>;
}
