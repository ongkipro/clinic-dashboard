// Konsol Vendor › Pengajuan Demo (HYG-AUDIT-94, RES2-20): the Ajukan Demo applications from KlinikMu's site, what is late first, filtered
// by state (?status=, an unknown one is not found). Platform owner and onboarding only, the menu rule (19 §3): another vendor role
// gets the permission state before any reader runs, and the database refuses and logs it anyway (vendor_console_demo_applications).
// The list carries no contact detail but the name; WhatsApp and email are on the detail page. Applicant text is React text (SEC-21).
import { CalendarClock, CalendarX2, MessageCircle, PhoneCall } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../_lib/scene";
import { KpiCard, KpiGrid } from "../../../components/dashboard/kpi-card";
import { SectionCard } from "../../../components/dashboard/section-card";
import type { DataColumn } from "../../../components/templates/data-table";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { buttonVariants } from "../../../components/ui/button";
import { FIELD_HINT, SECTION_H2 } from "../../../components/ui/form-styles";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge } from "../../../components/ui/status-badge";
import { demoApplications } from "../../../modules/vendor/demo/demo";
import { BRANCH_LABEL, DEMO_STATES, isDemoState, KEEP_MONTHS, pastKeep, ROLE_LABEL, STATE_LABEL, STATE_TONE } from "../../../modules/vendor/demo/labels";
import { LINKS, siteOrigin } from "../../klinikmu/_site";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, WhenCell, whenWib } from "../_lib/shell";
import { dayWords } from "../tenant/tenant-list";

export const metadata: Metadata = { title: "Pengajuan Demo" };

const HREF = "/vendor/pengajuan-demo";
const TITLE = "Pengajuan Demo";
const wibToday = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(now);
// Whom to call first: the date passed, today, new and never called, a later date, then the rest and the closed ones.
type Follow = { state: string; follow_up_on: string | null; created_at: string };
const isClosed = (a: Follow) => a.state === "ditolak" || a.state === "jadi_tenant";
const rank = (a: Follow, today: string) => (isClosed(a) ? 5 : a.follow_up_on ? (a.follow_up_on < today ? 0 : a.follow_up_on === today ? 1 : 3) : a.state === "baru" ? 2 : 4);
const byUrgency = (today: string) => (a: Follow, b: Follow) =>
  rank(a, today) - rank(b, today) || (a.follow_up_on ?? "").localeCompare(b.follow_up_on ?? "") || b.created_at.localeCompare(a.created_at);
function When({ a, today }: { a: Follow & { assigned_to: string | null }; today: string }) {
  if (isClosed(a)) return <span className="text-sm text-muted-foreground">Selesai</span>;
  return (
    <div className="grid gap-1 text-sm">
      {a.follow_up_on ? (
        <span className="flex flex-wrap items-center gap-1.5">
          {dayWords(a.follow_up_on)}
          {a.follow_up_on < today && <StatusBadge tone="danger">Terlambat</StatusBadge>}
          {a.follow_up_on === today && <StatusBadge tone="warning">Hari ini</StatusBadge>}
        </span>
      ) : <span>{a.state === "baru" ? "Belum dihubungi" : "Belum ada tanggal"}</span>}
      <span className="text-xs text-muted-foreground">{a.assigned_to ?? "Belum ada yang menangani"}</span>
    </div>
  );
}
// ACCESS-14, 0334: past its keeping time, not cleared and nobody told the applicant yet; a customer follows the contract file.
type Due = { state: string; state_changed_at: string; cleared_at: string | null; told_at: string | null; tell_after: boolean };
const late = (a: Due, now: Date) => a.state !== "jadi_tenant" && !a.cleared_at && !a.told_at && pastKeep(a.state_changed_at, now);
const flag = (a: Due, now: Date) => (a.tell_after ? "Sudah dihapus, kabari orangnya" : late(a, now) ? "Kabari sebelum dihapus" : null);
const Flag = ({ a, now }: { a: Due; now: Date }) => { const f = flag(a, now); return f && <StatusBadge tone="warning">{f}</StatusBadge>; };
const count = new Intl.NumberFormat("id-ID");

export default async function PengajuanDemoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} art={<PintuKhususScene />} />);
  const raw = (await searchParams).status;
  if (raw !== undefined && !isDemoState(raw)) notFound();
  const status = raw ?? null;
  const r = await demoApplications(await vendorPool(), gate.caller, status);
  if (!r.ok) throw new Error("vendor_console_demo_applications refused");
  const { counts } = r.data;
  const now = new Date();
  const today = wibToday(now);
  const all = [...r.data.rows].sort(byUrgency(today));
  const rows = all.filter((a) => !a.cleared_at); // a cleared one has nothing to work with: it only stands under "perlu dikabari"
  const site = siteOrigin();
  const tell = all.filter((a) => flag(a, now));
  const total = DEMO_STATES.reduce((n, x) => n + (counts[x] ?? 0), 0);
  type Row = (typeof rows)[number];
  // Over the whole list only: under a filter the rows are a part of it, and a count of them would read as all that waits.
  const waits = rows.filter((a) => !isClosed(a));
  const cut = all.length === 200 ? "Dari 200 terbaru" : undefined;
  const figures = status === null && total > 0 && (
    <div className="@container min-w-0">
      <KpiGrid label="Yang perlu dihubungi" cols={4}>
        <KpiCard id="terlambat" icon={CalendarX2} subject="care" label="Terlambat dihubungi" value={count.format(waits.filter((a) => a.follow_up_on && a.follow_up_on < today).length)} note={cut} />
        <KpiCard id="hari-ini" icon={CalendarClock} subject="main" label="Jadwal hari ini" value={count.format(waits.filter((a) => a.follow_up_on === today).length)} note={cut} />
        <KpiCard id="belum" icon={PhoneCall} subject="goods" label="Belum dihubungi" value={count.format(waits.filter((a) => a.state === "baru" && !a.follow_up_on).length)} note={cut} />
        <KpiCard id="dikabari" icon={MessageCircle} subject="office" label="Perlu dikabari" value={count.format(tell.length)} note={cut} href={tell.length > 0 ? "#kabari" : undefined} />
      </KpiGrid>
    </div>
  );
  const stateOf = (a: Row) => <><StatusBadge tone={STATE_TONE[a.state]}>{STATE_LABEL[a.state]}</StatusBadge><Flag a={a} now={now} /></>;
  const place = (a: Row) => `${a.city}, ${BRANCH_LABEL[a.branch_band] ?? a.branch_band}`;
  const role = (a: Row) => ROLE_LABEL[a.contact_role] ?? a.contact_role;
  const columns: [DataColumn<Row>, ...DataColumn<Row>[]] = [
    { id: "klinik", label: "Klinik", cell: (a) => <ItemCell name={a.clinic_name} href={`${HREF}/${a.id}`} code={place(a)} /> },
    { id: "kontak", label: "Kontak", cell: (a) => <>{a.contact_name}<span className="block text-xs text-muted-foreground">{role(a)}</span></> },
    { id: "status", label: "Status", cell: (a) => <span className="flex flex-wrap items-center gap-1.5">{stateOf(a)}</span> },
    { id: "lanjut", label: "Tindak lanjut", cell: (a) => <When a={a} today={today} /> },
    { id: "diajukan", label: "Diajukan", cell: (a) => <WhenCell at={a.created_at} /> },
  ];
  return shell(
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead
        href={HREF}
        lead="Calon klinik yang ingin melihat KlinikMu, dari yang paling perlu dihubungi."
        actions={<Link prefetch={false} className={`${buttonVariants()} no-underline`} href={`${HREF}/baru`}>Catat Pengajuan</Link>}
      />
      {figures}
      {tell.length > 0 && (
        <SectionCard id="kabari" title={`Orang yang perlu dikabari (${count.format(tell.length)})`} description={`Data pengajuan disimpan ${KEEP_MONTHS} bulan sejak status terakhirnya. Tanpa kabar yang dicatat, data tidak dihapus.`}>
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {tell.map((a) => (
              <li key={a.id} className="min-w-0 py-1.5 first:pt-0 last:pb-0">
                <ItemCell name={a.cleared_at ? `Pengajuan ${whenWib(a.created_at)}` : a.clinic_name} href={`${HREF}/${a.id}`} badge={<Flag a={a} now={now} />} />
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
      {total === 0 ? (
        <ListEmpty
          title="Belum ada pengajuan demo."
          action={
            site && (
              <a className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`} href={`${site}${LINKS.demo}`} target="_blank" rel="noopener noreferrer">
                Lihat Formulir Ajukan Demo
              </a>
            )
          }
        >
          Pengajuan masuk sendiri dari formulir di situs KlinikMu; yang lewat telepon atau WhatsApp ditulis dengan Catat Pengajuan.
        </ListEmpty>
      ) : (
        <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-labelledby="daftar">
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="daftar" className={SECTION_H2}>Daftar pengajuan demo</h2>
            <p className={FIELD_HINT}>
              {status ? `${count.format(rows.length)} pengajuan · ${STATE_LABEL[status]}` : `${count.format(total)} pengajuan`}
              {all.length === 200 ? " (200 terbaru ditampilkan)" : ""}
              {status === null && r.data.cleared > 0 && ` · ${count.format(r.data.cleared)} data dihapus`}
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <LinkTabs
              label="Saring status"
              variant="pills"
              as="div"
              ariaCurrent="true"
              items={[
                { label: "Semua", href: HREF, active: status === null, count: total },
                ...DEMO_STATES.map((x) => ({ label: STATE_LABEL[x], href: `${HREF}?status=${x}`, active: status === x, count: counts[x] ?? 0 })),
              ]}
            />
            {status && <Link prefetch={false} className={`${buttonVariants({ variant: "ghost", size: "sm" })} no-underline`} href={HREF}>Hapus Filter</Link>}
          </div>
          {rows.length === 0 ? (
            <ListEmpty filtered title="Tidak ada pengajuan untuk filter ini." />
          ) : (
            <TableOrRows
              label="Daftar pengajuan demo"
              columns={columns}
              rows={rows}
              rowKey={(a) => a.id}
              row={(a) => (
                <WorkRow key={a.id} name={a.clinic_name} href={`${HREF}/${a.id}`} detail={place(a)} badge={stateOf(a)}>
                  <When a={a} today={today} />
                  <p className={FIELD_HINT}>{`Kontak ${a.contact_name} (${role(a)}) · Diajukan ${whenWib(a.created_at)}`}</p>
                </WorkRow>
              )}
            />
          )}
        </section>
      )}
    </div>,
  );
}
