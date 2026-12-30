// Kepatuhan & Pendapat Ahli (UX-58, PR-97): opens on what ends, is late, was refused or waits for this reader (AU-people-settings-32); under Semua every
// obligation with its status, validity and the features that need it, as a table where there is room and as compact rows below that. Vendor obligations are folded and show status only.
import { TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable, UntilTier } from "../../../components/templates/data-table";
import { FormSection } from "../../../components/templates/form-page";
import { SecondTrack } from "../../../components/templates/own-tabs";
import { ItemCell } from "../../../components/templates/person";
import { ListPage, Row, RowList } from "../../../components/templates/templates";
import { Disclosure } from "../../../components/ui/disclosure";
import { EmptyState, LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { AREA_LABEL, type RegisterRow, STATUS_LABEL as STATUS } from "../../../modules/compliance/compliance";
import { loadRegister, type PapersDue } from "./data";
import { badge, gateNames, validity } from "./wording";

export const metadata: Metadata = { title: "Kepatuhan & Pendapat Ahli" };

// Work first: what stopped or was refused, then missing and waiting items, the approved ones last (the reader sorts by area key).
const ORDER = ["revoked", "expired", "rejected", "missing", "submitted", "approved"];
const TITLE = "Kepatuhan & Pendapat Ahli";
const SUBTITLE = "Bukti yang harus dimiliki klinik, dan fitur yang menunggunya.";

const paperLine = (d: PapersDue) => {
  const parts = [d.past > 0 && `${d.past} dokumen cabang habis masa berlakunya`, d.soon > 0 && `${d.soon} habis dalam 60 hari`, d.report > 0 && `${d.report} pergantian dokter atau penanggung jawab belum dilaporkan`].filter((x): x is string => !!x);
  const line = new Intl.ListFormat("id").format(parts);
  return parts.length ? `${d.past || !d.soon ? line : line.replace(/^(\d+) habis/, "$1 dokumen cabang habis")}.` : null;
};

function Duties({ label, rows }: { label: string; rows: RegisterRow[] }) {
  // "Diperlukan untuk": the feature also needs its other evidence; approving one item alone does not open it.
  return (
    <div className="@container min-w-0">
      <div className="hidden min-w-0 @min-[48em]:block">
        <DataTable caption={label} rows={rows} rowKey={(r) => r.obligationKey} columns={[
          { id: "kewajiban", label: "Kewajiban", cell: (r) => <ItemCell name={r.label} href={`/kepatuhan/${r.obligationKey}`} code={<UntilTier at="t4">{AREA_LABEL[r.area]}</UntilTier>} /> },
          { id: "bidang", label: "Bidang", at: "t4", cell: (r) => <span className="@min-[64em]:whitespace-nowrap">{AREA_LABEL[r.area]}</span> },
          { id: "status", label: "Status", cell: (r) => <StatusBadge tone={badge(r).tone} className="whitespace-nowrap">{badge(r).label}</StatusBadge> },
          { id: "berlaku", label: "Berlaku sampai", cell: (r) => <span className="inline-block min-w-[6.5rem] whitespace-nowrap">{validity(r, true) ?? (r.status === "revoked" ? "Tidak berlaku lagi" : "Belum berlaku")}</span>, off: (r) => validity(r) === null },
          { id: "fitur", label: "Diperlukan untuk", cell: (r) => (r.gates.length ? gateNames(r.gates) : "Tidak mengunci fitur"), off: (r) => r.gates.length === 0 },
          ...(rows[0].scope === "tenant" ? [{ id: "aksi", label: "Aksi", cell: (r: RegisterRow) => (
            <Link href={`/kepatuhan/${r.obligationKey}`} prefetch={false} className="inline-flex min-h-[var(--target)] items-center whitespace-nowrap font-medium text-primary underline-offset-2 hover:underline">{r.mayAct && r.status !== "approved" && r.status !== "submitted" ? "Unggah bukti" : r.mayDecide && r.status === "submitted" ? "Periksa" : "Lihat"}<span className="sr-only"> {r.label}</span></Link>
          ) }] : []),
        ]} />
      </div>
      <div className="min-w-0 @min-[48em]:hidden">
        <RowList label={label}>
          {rows.map((r) => (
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
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadRegister(typeof q.status === "string" ? q.status : undefined);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "register kepatuhan", page: "/kepatuhan", role: p.role }} />;
  const filters = [
    { label: "Perlu diurus", href: "/kepatuhan", active: p.filter === null, count: p.due },
    { label: "Semua", href: "/kepatuhan?status=semua", active: p.filter === "semua", count: p.total },
    ...(["missing", "submitted", "approved", "rejected", "revoked", "expired"] as const).map((s) => ({ label: STATUS[s].label, href: `/kepatuhan?status=${s}`, active: p.filter === s, count: p.counts[s] ?? 0 })).filter((f) => f.count > 0 || f.active),
  ];
  const papers = p.filter === null && p.papers ? paperLine(p.papers) : null;
  const state =
    p.rows.length || p.filter === null ? { kind: "rows" as const }
    : p.filter !== "semua" ? { kind: "filtered-empty" as const, message: "Tidak ada kewajiban dengan status ini.", clearHref: "/kepatuhan" }
    : { kind: "empty" as const, message: "Belum ada kewajiban kepatuhan yang tercatat." };
  const sorted = [...p.rows].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const clinic = sorted.filter((r) => r.scope === "tenant"), vendor = sorted.filter((r) => r.scope === "vendor");
  const missing = p.filter === null ? p.missing : 0;
  const holding = p.filter === null ? p.holding : 0;
  const missingLine = holding === 0
    ? `${missing} kewajiban belum ada buktinya. Tidak mendesak: yang terkunci hanya fitur yang memerlukannya. `
    : holding === missing
      ? `${missing} kewajiban belum ada buktinya. Semuanya harus disetujui sebelum klinik melayani pasien asli. `
      : `${missing} kewajiban belum ada buktinya. ${holding} di antaranya harus disetujui sebelum klinik melayani pasien asli; yang lain hanya mengunci fiturnya sendiri. `;
  return (
    <ListPage as="section" title={TITLE} subtitle={SUBTITLE} filters={state.kind === "rows" ? undefined : filters} state={state}>
      {(clinic.length > 0 || p.filter === null) && (
        <FormSection title={p.filter === null ? "Perlu diurus" : "Kewajiban klinik"} description={p.filter === null ? "Habis atau hampir habis, ditolak, atau menunggu persetujuan." : `${clinic.length} kewajiban. Diurus oleh klinik. Buka satu kewajiban untuk melihat buktinya.`} stacked
          action={<SecondTrack label="Tampilan" items={filters} />}>
          {papers && (
            <p role="note" className="m-0 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-warning/30 bg-warning-soft/55 px-3 py-2 text-sm">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{papers}</span>
          <Link href="/kepatuhan/dokumen" prefetch={false} className="font-medium text-primary underline-offset-2 hover:underline">Buka Dokumen Cabang</Link>
        </p>
      )}
          {clinic.length > 0 ? <Duties label="Kewajiban klinik" rows={clinic} /> : <EmptyState message={papers ? "Tidak ada bukti yang habis, ditolak, atau menunggu Anda." : "Tidak ada yang perlu diurus sekarang."} />}
        </FormSection>
      )}
      {missing > 0 && (
        <p className="m-0 text-sm text-muted-foreground">{missingLine}<Link href="/kepatuhan?status=missing" prefetch={false} className="font-medium text-primary underline-offset-2 hover:underline">Lihat daftarnya</Link></p>
      )}
      {vendor.length > 0 && (clinic.length > 0
        ? <Disclosure summary="Diurus KlinikMu, klinik hanya melihat statusnya" count={vendor.length}><Duties label="Kewajiban KlinikMu" rows={vendor} /></Disclosure>
        : <FormSection title="Kewajiban KlinikMu" action={p.filter !== null && <SecondTrack label="Tampilan" items={filters} />} description={`${vendor.length} kewajiban. Diurus KlinikMu. Klinik hanya melihat statusnya.`} stacked><Duties label="Kewajiban KlinikMu" rows={vendor} /></FormSection>)}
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
