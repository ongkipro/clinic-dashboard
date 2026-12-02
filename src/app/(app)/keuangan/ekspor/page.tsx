// Ekspor (19 §2.12, UX-22 ▸ Ekspor; HYG-NAV-2): Finance's export hub — sub-ledger and transaction-set CSVs for the month to date (A-14),
// the journal CSV only once the posting map is signed and the books activated (shown blocked otherwise, with who unblocks it), and the
// commission CSV per recipient of each submitted batch. Each link is an existing route handler that re-checks role and gate. No patient
// data in any export. Other periods: Piutang & Kewajiban and Buku Besar pages.
import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadEkspor } from "./data";
import { ALL_KINDS, batchHref, exportableBatch, exportLabel, journalGate, journalHref, monthToDate, subledgerHref } from "./model";

export const metadata: Metadata = { title: "Ekspor Keuangan — Clinic Dashboard" };
const TITLE = "Ekspor Keuangan"; // distinct from the owner's "Ekspor Data Klinik" (/ekspor)
const muted = "m-0 text-sm text-muted-foreground";
const dl = "inline-flex min-h-[var(--target)] items-center gap-1.5 font-semibold text-[var(--tint)]";
const inline = "font-semibold text-[var(--tint)]"; // inline text links stay at text height (no 44 px block inside a sentence)
const card = "grid min-w-0 content-start gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const Main = ({ children }: { children: React.ReactNode }) => <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</main>;
const dayFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const day = (iso: string) => dayFmt.format(new Date(`${iso}T00:00:00Z`));

async function Body() {
  const p = await loadEkspor();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <Main><PageTitle title={TITLE} /><PermissionState object="ekspor keuangan" /></Main>;
  const period = monthToDate(p.today);
  const gate = journalGate(p.ledger);
  const batches = p.batches.filter((b) => exportableBatch(b.state));
  return (
    <Main>
      <PageTitle title={TITLE} />
      <p className={muted}>
        {`Bulan berjalan: ${period.from === period.to ? day(period.from) : `${day(period.from)} – ${day(period.to)}`}. `}
        Periode lain: <Link href="/keuangan/kewajiban" className={inline}>Piutang & Kewajiban</Link> · <Link href="/keuangan/buku-besar" className={inline}>Buku Besar</Link>. Tidak ada data pasien dalam ekspor.
      </p>
      <div className="grid min-w-0 gap-4 min-[1180px]:grid-cols-2 items-start">
        <section aria-labelledby="sub" className={card}>
          <h2 id="sub" className="m-0 text-base font-semibold text-foreground">Rincian buku & transaksi (CSV)</h2>
          <ul className="m-0 grid list-none gap-0 p-0">
            {ALL_KINDS.map((k) => (
              <li key={k}>
                <a href={subledgerHref(k, period)} download className={dl}><Download aria-hidden="true" className="size-4" />{exportLabel(k)}<span className="text-xs font-normal text-muted-foreground">CSV</span></a>
              </li>
            ))}
          </ul>
        </section>
        <div className="grid min-w-0 content-start gap-4">
          <section aria-labelledby="jurnal" className={card}>
            <h2 id="jurnal" className="m-0 text-base font-semibold text-foreground">Jurnal (CSV)</h2>
            {gate.kind === "open" && <a href={journalHref(period)} download className={dl}>Ekspor Jurnal</a>}
            {gate.kind === "blocked" && <BlockedState reason={gate.reason} unblock={gate.unblock} />}
            {gate.kind === "blocked" && gate.href && <Link href={gate.href} className={dl}>Lihat di Kepatuhan</Link>}
            {gate.kind === "unknown" && <p className={muted}>Status buku besar belum tersedia.</p>}
          </section>
          <section aria-labelledby="komisi" className={card}>
            <h2 id="komisi" className="m-0 text-base font-semibold text-foreground">Komisi per penerima (CSV)</h2>
            {batches.length === 0 ? <p className={muted}>Belum ada batch komisi yang diajukan.</p> : (
              <ul className="m-0 grid list-none gap-1 p-0">
                {batches.map((b) => (
                  <li key={b.id} className="flex min-w-0 flex-wrap items-center gap-2">
                    <a href={batchHref(b.id)} download className={dl}>Batch {b.period}</a>
                    <StatusBadge tone={b.state === "paid" ? "success" : b.state === "approved" ? "neutral" : "warning"}>{b.state === "paid" ? "Dibayar" : b.state === "approved" ? "Disetujui" : "Menunggu persetujuan"}</StatusBadge>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </Main>
  );
}

export default function EksporKeuanganPage() {
  return <Suspense fallback={<Main><LoadingList rows={4} label="Memuat ekspor" /></Main>}><Body /></Suspense>;
}
