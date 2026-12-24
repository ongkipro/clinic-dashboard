// Rekap Hari Ini (0366): what each person did with the leads today, as counts to read or to send on (Salin Teks). CS and BC see their own row, a
// manager the own branch, the owner everyone (lead_day_recap). By name and without a total per person: a report, not a ranking. No lead is named.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { BeresScene } from "../../../../components/art/scenes";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { ListPage } from "../../../../components/templates/templates";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ReadyText } from "../../../../components/ui/ready-text";
import type { LeadRecap } from "../../../../modules/crm/leads/leads";
import { loadRecap, RECAP_READERS } from "../data";
import { dayText } from "../labels";
import { COUNTS, recapText } from "./text";

export const metadata: Metadata = { title: "Rekap Hari Ini" };
const TITLE = "Rekap Hari Ini";
const BACK = { label: "Lead & Pipeline", href: "/lead" };
type Person = LeadRecap["people"][number];

async function Body() {
  const d = await loadRecap();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage title={TITLE} state={{ kind: "permission", object: "rekap lead", roles: [...RECAP_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage title={TITLE} back={BACK} state={{ kind: "error", message: "Rekap belum bisa dimuat.", retryHref: "/lead/rekap" }} />;
  const r = d.d;
  const own = r.role === "central_cs" || r.role === "bc";
  return (
    <ListPage title={TITLE} back={BACK}
      subtitle={`${dayText(r.day)}. ${own ? "Pekerjaan Anda dengan lead hari ini." : r.role === "manager" ? `Pekerjaan tim dengan lead ${r.branch_name ?? "cabang Anda"} hari ini.` : "Pekerjaan tim dengan lead di semua cabang hari ini."}`}
      state={r.people.length > 0 ? { kind: "rows" } : { kind: "empty", art: <BeresScene />, message: "Belum ada lead yang dikerjakan hari ini." }}>
      <TableOrRows<Person> label="Rekap lead per orang" rows={r.people} rowKey={(p) => p.staff_id}
        columns={[{ id: "nama", label: "Nama", fill: true, cell: (p) => p.name }, ...COUNTS.map(([k, label]) => ({ id: k, label, numeric: true, cell: (p: Person) => String(p[k]) }))]}
        row={(p) => <WorkRow key={p.staff_id} person name={p.name} detail={COUNTS.map(([k, label]) => `${label} ${p[k]}`).join(" · ")} />} />
      <SectionCard id="kirim-rekap" title="Kirim rekap" description="Salin lalu tempel di grup kerja. Isinya angka saja, tanpa nama calon pasien.">
        <ReadyText name="Teks rekap" text={recapText(r, dayText(r.day))} />
      </SectionCard>
    </ListPage>
  );
}

export default function RekapLeadPage() {
  return <Suspense fallback={<ListPage title={TITLE} back={BACK} state={{ kind: "loading" }} />}><Body /></Suspense>;
}
