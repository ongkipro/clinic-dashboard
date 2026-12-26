// Ekspor (19 §2.12, UX-22 ▸ Ekspor; HYG-NAV-2): Finance's export hub — sub-ledger and transaction-set CSVs for the period shown (A-14; this
// month to date, last month or a range, UX4C-06),
// the journal CSV only once the posting map is signed and the books activated (shown blocked otherwise, with who unblocks it), and the
// commission CSV per recipient of each submitted batch. Each link is an existing route handler that re-checks role and gate. No patient
// data in any export. Per branch: Piutang & Kewajiban and Buku Besar pages.
import type { Metadata } from "next";
import { cn } from "cn";
import { ChevronRight, Download } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { PageTitle } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadEkspor } from "./data";
import { batchHref, exportableBatch, fileHref, journalGate, journalHref, subledgerHref } from "./model";
import { monthName } from "../tutup-bulan/labels";
import { RefusalAlert } from "../../../../components/ui/refusal-alert";
import { EXPORT_REFUSAL } from "../kewajiban/labels";
import { ExportLinks } from "../export-links";
import { periodHref, periodOf } from "../period";
import { PeriodBar } from "../period-bar";

export const metadata: Metadata = { title: "Ekspor Keuangan" };
const TITLE = "Ekspor Keuangan"; // distinct from the owner's "Ekspor Data Klinik" (/ekspor)
const muted = "m-0 text-sm text-muted-foreground";
const button = cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5 self-start justify-self-start no-underline");
const Main = ({ children }: { children: React.ReactNode }) => <main className="@container grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</main>;
const dayFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const day = (iso: string) => dayFmt.format(new Date(`${iso}T00:00:00Z`));

type Q = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const sp = await searchParams;
  const p = await loadEkspor();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <Main><PermissionState title={TITLE} object="ekspor keuangan" page="/keuangan/ekspor" role={p.role} /></Main>;
  const period = periodOf({ dari: one(sp.dari), sampai: one(sp.sampai) }, p.today);
  const gate = journalGate(p.ledger);
  const refusal = typeof sp.ekspor === "string" && Object.hasOwn(EXPORT_REFUSAL, sp.ekspor) ? EXPORT_REFUSAL[sp.ekspor] : undefined;
  const months = [...new Set([p.month, period.from.slice(0, 7), p.today.slice(0, 7)])].filter((m) => m <= p.today.slice(0, 7));
  const batches = p.batches.filter((b) => exportableBatch(b.state));
  return (
    <Main>
      <PageTitle title={TITLE} subtitle="Berkas CSV untuk akuntan, tanpa data pasien." />
      <RefusalAlert state={{ error: refusal }} />
      <SectionCard id="berkas-akuntan" title="Berkas Akuntan" description="Satu berkas ZIP untuk satu bulan, semua cabang: jurnal, hasil per tindakan, semua rincian di bawah, dan daftar isi dengan jumlahnya. Dihitung sebagai satu unduhan.">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {months.map((m, i) => <a key={m} href={fileHref(m)} className={cn(buttonVariants({ variant: i === 0 ? "default" : "outline", size: "sm" }), "gap-1.5 no-underline")}><Download aria-hidden="true" className="size-4" />{`Unduh ${monthName(m)}${m === p.today.slice(0, 7) ? " (berjalan)" : ""}`}</a>)}
        </div>
        {gate.kind === "blocked" && <p className={muted}>Jurnal belum ikut di dalamnya: {gate.reason.replace("Ekspor jurnal", "ekspor jurnal")}.</p>}
        {p.unnumbered.length > 0 && <p className={muted}>{`${p.unnumbered.length} akun yang dipakai di ${monthName(p.month)} belum punya nomor dari akuntan: ${p.unnumbered.slice(0, 5).map((a) => a.label).join(", ")}${p.unnumbered.length > 5 ? `, dan ${p.unnumbered.length - 5} lainnya` : ""}.`}</p>}
        <Link href="/keuangan/ekspor/nomor-akun" className={button}>Nomor Akun Akuntan<ChevronRight aria-hidden="true" className="size-4" /></Link>
      </SectionCard>
      <PeriodBar action="/keuangan/ekspor" from={period.from} to={period.to} today={p.today} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[60em]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <SectionCard id="sub" title="Rincian saldo dan transaksi (CSV)" description={`Periode ${period.from === period.to ? day(period.from) : `${day(period.from)} – ${day(period.to)}`}, semua cabang.`}>
          <ExportLinks href={(k) => subledgerHref(k, period)} />
          <p className={muted}>Perlu satu cabang saja? Buka halamannya, pilih cabang, lalu tekan Ekspor. Paling banyak 5 berkas tiap 5 menit.</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Link href={periodHref("/keuangan/kewajiban", period)} className={button}>Piutang & Kewajiban<ChevronRight aria-hidden="true" className="size-4" /></Link>
            <Link href={periodHref("/keuangan/buku-besar", period)} className={button}>Buku Besar<ChevronRight aria-hidden="true" className="size-4" /></Link>
          </div>
        </SectionCard>
        <div className="grid min-w-0 content-start gap-4">
          <SectionCard id="jurnal" title="Jurnal (CSV)">
            {gate.kind === "open" && <a href={journalHref(period)} className={button}><Download aria-hidden="true" className="size-4" />Ekspor Jurnal</a>}
            {gate.kind === "blocked" && <BlockedState reason={gate.reason} unblock={gate.unblock} />}
            {gate.kind === "blocked" && gate.href && <Link href={gate.href} className={button}>Lihat di Kepatuhan<ChevronRight aria-hidden="true" className="size-4" /></Link>}
            {gate.kind === "unknown" && <p className={muted}>Status buku besar belum tersedia.</p>}
          </SectionCard>
          <SectionCard id="komisi" title="Komisi per penerima (CSV)">
            {batches.length === 0 ? <p className={muted}>Belum ada batch komisi yang diajukan.</p> : (
              <ul className="m-0 grid list-none divide-y divide-border border-y border-border p-0">
                {batches.map((b) => (
                  <li key={b.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
                    <a href={batchHref(b.id)} className="inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center gap-1.5 text-sm font-medium text-foreground no-underline hover:underline">
                      <Download aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />Batch {b.period}
                    </a>
                    <StatusBadge tone={b.state === "paid" ? "success" : b.state === "approved" ? "neutral" : "warning"}>{b.state === "paid" ? "Dibayar" : b.state === "approved" ? "Disetujui" : "Menunggu persetujuan"}</StatusBadge>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>
      </div>
    </Main>
  );
}

export default function EksporKeuanganPage({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<Main><PageTitle title={TITLE} /><LoadingList rows={4} label="Memuat ekspor" /></Main>}><Body searchParams={searchParams} /></Suspense>;
}
