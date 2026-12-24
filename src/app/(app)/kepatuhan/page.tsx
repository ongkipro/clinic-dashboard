// Kepatuhan & Pendapat Ahli (UX-58, PR-97): every obligation with its status, validity and the features that need it, as a table
// where there is room and as compact rows below that; vendor obligations show status only.
import { FileText } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable } from "../../../components/templates/data-table";
import { FormSection } from "../../../components/templates/form-page";
import { ItemCell } from "../../../components/templates/person";
import { ListPage, Row, RowList } from "../../../components/templates/templates";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { AREA_LABEL, STATUS_LABEL as STATUS } from "../../../modules/compliance/compliance";
import { loadRegister } from "./data";
import { badge, gateNames, validity } from "./wording";

export const metadata: Metadata = { title: "Kepatuhan & Pendapat Ahli — Clinic Dashboard" };

// Work first: missing and waiting items before the approved ones (the reader sorts by area key).
const ORDER = ["missing", "rejected", "revoked", "expired", "submitted", "approved"];
const TITLE = "Kepatuhan & Pendapat Ahli";
const SUBTITLE = "Dokumen dan pendapat ahli yang harus dimiliki klinik, dan fitur yang menunggunya.";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadRegister(typeof q.status === "string" ? q.status : undefined);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "register kepatuhan", page: "/kepatuhan", role: p.role }} />;
  const filters = [
    { label: "Semua", href: "/kepatuhan", active: p.filter === null, count: p.total },
    ...(["missing", "submitted", "approved", "rejected", "revoked", "expired"] as const).map((s) => ({ label: STATUS[s].label, href: `/kepatuhan?status=${s}`, active: p.filter === s, count: p.counts[s] ?? 0 })).filter((f) => f.count > 0 || f.active),
  ];
  const state =
    p.rows.length ? { kind: "rows" as const }
    : p.filter ? { kind: "filtered-empty" as const, message: "Tidak ada kewajiban dengan status ini.", clearHref: "/kepatuhan" }
    : { kind: "empty" as const, message: "Belum ada kewajiban kepatuhan yang tercatat." };
  const sorted = [...p.rows].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const groups = [
    { label: "Kewajiban klinik", note: "Diurus oleh klinik. Buka satu kewajiban untuk melihat buktinya.", rows: sorted.filter((r) => r.scope === "tenant") },
    { label: "Kewajiban penyedia aplikasi", note: "Diurus oleh penyedia aplikasi; klinik hanya melihat statusnya.", rows: sorted.filter((r) => r.scope === "vendor") },
  ].filter((g) => g.rows.length);
  return (
    <ListPage as="section" title={TITLE} subtitle={SUBTITLE} secondary={p.papers ? [{ label: "Dokumen Cabang", href: "/kepatuhan/dokumen", icon: <FileText /> }] : []} filters={filters} state={state}>
      {groups.map((g) => (
        <FormSection key={g.label} title={g.label} description={`${g.rows.length} kewajiban. ${g.note}`} stacked>
          {/* "Diperlukan untuk": the feature also needs its other evidence; approving one item alone does not open it. */}
          <div className="@container min-w-0">
            <div className="hidden min-w-0 @min-[48em]:block">
              <DataTable caption={g.label} rows={g.rows} rowKey={(r) => r.obligationKey} columns={[
                { id: "kewajiban", label: "Kewajiban", cell: (r) => <ItemCell name={r.label} href={`/kepatuhan/${r.obligationKey}`} /> },
                { id: "bidang", label: "Bidang", cell: (r) => <span className="@min-[64em]:whitespace-nowrap">{AREA_LABEL[r.area]}</span> },
                { id: "status", label: "Status", cell: (r) => <StatusBadge tone={badge(r).tone} className="whitespace-nowrap">{badge(r).label}</StatusBadge> },
                { id: "berlaku", label: "Berlaku sampai", cell: (r) => <span className="inline-block min-w-[6.5rem] whitespace-nowrap">{validity(r, true) ?? "Belum berlaku"}</span>, off: (r) => validity(r) === null },
                { id: "fitur", label: "Diperlukan untuk", cell: (r) => (r.gates.length ? gateNames(r.gates) : "Tidak mengunci fitur"), off: (r) => r.gates.length === 0 },
              ]} />
            </div>
            <div className="min-w-0 @min-[48em]:hidden">
              <RowList label={g.label}>
                {g.rows.map((r) => (
                  <Row
                    key={r.obligationKey}
                    href={`/kepatuhan/${r.obligationKey}`}
                    title={r.label}
                    subtitle={[AREA_LABEL[r.area], validity(r), r.gates.length ? `Diperlukan untuk: ${gateNames(r.gates)}` : null].filter(Boolean).join(" · ")}
                    badge={<StatusBadge tone={badge(r).tone}>{badge(r).label}</StatusBadge>}
                  />
                ))}
              </RowList>
            </div>
          </div>
        </FormSection>
      ))}
    </ListPage>
  );
}

export default function KepatuhanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
