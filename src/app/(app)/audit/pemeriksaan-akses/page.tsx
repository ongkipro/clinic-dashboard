// Pemeriksaan Akses Rekam Medis (/audit/pemeriksaan-akses, ACCESS-01): once a month the facility head looks at a small sample of who opened a
// record at the branch, and notes that it was done. Read only apart from that note; nothing clinical is shown.
import type { Metadata } from "next";
import { ChevronLeft, ChevronRight, FileText } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import type { DataColumn } from "../../../../components/templates/data-table";
import { FormSection } from "../../../../components/templates/form-page";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage, PageTitle, Row } from "../../../../components/templates/templates";
import { CARD_PAIRS } from "../../../../components/templates/tiers";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { AccessOpening } from "../../../../modules/audit/access-check";
import { ZONE } from "../../hari-ini/labels";
import { loadAccessCheck } from "./data";
import { CheckForm } from "./form";

export const metadata: Metadata = { title: "Pemeriksaan Akses Rekam Medis — Clinic Dashboard", robots: { index: false, follow: false } };
const TITLE = "Pemeriksaan Akses Rekam Medis";
const PATH = "/audit/pemeriksaan-akses";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const monthText = (m: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const role = (r: string) => ROLE_LABEL[r as Role] ?? r;

const Signs = ({ r }: { r: AccessOpening }) => (
  <span className="flex flex-wrap gap-1.5">
    {r.staff_record && <StatusBadge tone="warning">Nama sama dengan staf</StatusBadge>}
    {r.present ? <StatusBadge tone="neutral">Pasien datang hari itu</StatusBadge> : <StatusBadge tone="warning">Pasien tidak datang hari itu</StatusBadge>}
  </span>
);

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadAccessCheck(typeof q.bulan === "string" ? q.bulan : undefined);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "pemeriksaan akses rekam medis", page: PATH, role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  const { rows, checks, openings } = d.sample;
  const at = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: d.head.tz }).format(new Date(iso))} ${ZONE[d.head.tz] ?? ""}`.trim();
  const label = monthText(d.month);
  const columns: [DataColumn<AccessOpening>, ...DataColumn<AccessOpening>[]] = [
    { id: "staf", label: "Dibuka oleh", cell: (r) => <PersonCell name={r.staff_name} role={role(r.acting_role)} detail={role(r.acting_role)} /> },
    { id: "pasien", label: "Pasien", cell: (r) => <ItemCell name={r.patient_name} code={r.patient_mrn} href={`/pasien/${r.patient_id}`} /> },
    { id: "waktu", label: "Waktu", cell: (r) => <span className="tabular-nums">{at(r.at)}</span> },
    { id: "tanda", label: "Yang perlu dilihat", cell: (r) => <Signs r={r} /> },
  ];
  const step = (to: string, text: string, older: boolean) => (
    <Link href={`${PATH}?bulan=${to}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>
      {older && <ChevronLeft aria-hidden="true" />}{text}{!older && <ChevronRight aria-hidden="true" />}
    </Link>
  );
  return (
    <>
      <ListPage
        as="section"
        title={TITLE}
        subtitle={`${label} · ${d.head.branch}. Lihat apakah setiap pembukaan punya alasan melayani pasien.`}
        secondary={[{ label: "Kebijakan Akses", href: "/audit/kebijakan-akses", icon: <FileText /> }]}
        toolbar={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <nav aria-label="Pilih bulan" className="flex flex-wrap gap-2">{d.older && step(d.older, monthText(d.older), true)}{d.newer && step(d.newer, monthText(d.newer), false)}</nav>
            <StatusBadge tone={checks.length > 0 ? "success" : "warning"}>{`${label} ${checks.length > 0 ? "sudah" : "belum"} diperiksa`}</StatusBadge>
          </div>
        }
        state={rows.length > 0 ? { kind: "rows" } : { kind: "empty", message: `Tidak ada rekam medis yang dibuka staf lain pada ${label}.` }}
      >
        <p className={muted}>
          {`Contoh ${rows.length} dari ${openings} pembukaan: semua pasien yang namanya sama dengan staf, ditambah paling banyak 20 yang dipilih sistem. Rekam medis yang Anda buka sendiri tidak ikut di sini; Owner dapat melihatnya di Log Audit.`}
        </p>
        <TableOrRows label="Contoh pembukaan rekam medis" columns={columns} rows={rows} rowKey={(r) => String(r.seq)} row={(r) => (
          <Row key={r.seq} href={`/pasien/${r.patient_id}`} title={r.patient_name} subtitle={`${r.patient_mrn} · ${r.staff_name} (${role(r.acting_role)}) · ${at(r.at)}`}><Signs r={r} /></Row>
        )} />
      </ListPage>
      <div data-slot="card-pairs" className={CARD_PAIRS}>
        <section className="contents"><CheckForm key={d.month} ctx={d.ctx} month={d.month} label={label} again={checks.length > 0} /></section>
        <FormSection stacked title={`Riwayat pemeriksaan ${label}`}>
          {checks.length === 0 ? <p role="status" className={muted}>Belum diperiksa.</p> : (
            <ul className="m-0 grid list-none divide-y divide-border p-0">
              {checks.map((c) => (
                <li key={c.at} className="grid gap-0.5 py-3 text-sm first:pt-0 last:pb-0">
                  <span className="font-medium">{`${at(c.at)} · ${c.by} · ${c.rows} baris dilihat`}</span>
                  {c.note && <span className="whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">{c.note}</span>}
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      </div>
    </>
  );
}

export default function PemeriksaanAksesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={6} label="Memuat contoh pembukaan" /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
