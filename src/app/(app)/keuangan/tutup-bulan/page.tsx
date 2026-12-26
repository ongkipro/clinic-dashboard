// Tutup Bulan (0286, GAPS N10 point 4; 19 §2.12): everything that is still open for a month that is over or still running (0585: looked at, not locked), each with its count and the page that settles it, then
// the lock and the journal file. Open shifts and waiting postings stop the lock (provisional, FUTURE-CHANGES); the rest warns. Finance works here, the owner
// reads. Before this page the lock was one question on Jurnal & Buku Besar that named nothing.
import type { Metadata } from "next";
import { cn } from "cn";
import { ChevronRight, CircleCheck, Download, OctagonAlert, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { CardNote, SectionCard } from "../../../../components/dashboard/section-card";
import { FormColumns } from "../../../../components/templates/form-page";
import { FILTER_FORM } from "../../../../components/templates/list-toolbar";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { FormMonthPicker } from "../../../../components/ui/form-month";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { CloseCheck } from "../../../../modules/accounting/close/close";
import { day } from "../buku-besar/labels";
import { journalGate, journalHref } from "../ekspor/model";
import { loadClose, READERS } from "./data";
import { LockForm } from "./forms";
import { type CheckItem, checkItems, type CheckState, lockState, monthDays, monthName } from "./labels";

export const metadata: Metadata = { title: "Tutup Bulan" };
const TITLE = "Tutup Bulan";
const SUBTITLE = "Periksa yang belum selesai, kunci bulannya, lalu unduh jurnalnya.";
const PATH = "/keuangan/tutup-bulan";
const button = cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline");
const muted = "m-0 max-w-[65ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
const STATE: Record<CheckState, { icon: React.ReactNode; badge: string; tone: "danger" | "warning" | "success" }> = {
  block: { icon: <OctagonAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />, badge: "Menahan kunci", tone: "danger" },
  warn: { icon: <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />, badge: "Perlu diperiksa", tone: "warning" },
  done: { icon: <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />, badge: "Beres", tone: "success" },
};
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const Item = ({ i }: { i: CheckItem }) => (
  <li id={i.id} className="flex min-w-0 scroll-mt-20 items-start gap-3 py-4 first:pt-0 last:pb-0">
    {STATE[i.state].icon}
    <div className="grid min-w-0 flex-1 gap-2 text-sm">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="m-0 min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{i.title}</h3>
        <StatusBadge tone={STATE[i.state].tone}>{STATE[i.state].badge}</StatusBadge>
      </div>
      <p className="m-0 tabular-nums [overflow-wrap:anywhere]">{i.found}</p>
      {i.state !== "done" && (
        <>
          {i.rows.length > 0 && (
            <ul aria-label={i.title} className="m-0 grid min-w-0 list-none divide-y divide-border border-y border-border p-0">
              {i.rows.map((r) => {
                const text = <span className="grid min-w-0 gap-0.5"><span className="font-medium text-foreground [overflow-wrap:anywhere]">{r.text}</span>{r.detail && <span className="text-xs tabular-nums text-muted-foreground [overflow-wrap:anywhere]">{r.detail}</span>}</span>;
                return (
                  <li key={r.key} className="min-w-0">
                    {r.href ? <Link href={r.href} prefetch={false} className="flex min-h-[var(--target)] min-w-0 items-center justify-between gap-3 py-2 no-underline hover:underline">{text}<ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /></Link>
                      : <span className="flex min-h-[var(--target)] min-w-0 items-center py-2">{text}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {i.help && <p className={muted}>{i.help}</p>}
          {i.link && <Link href={i.link.href} className={button}>{i.link.label}<ChevronRight aria-hidden="true" className="size-4" /></Link>}
        </>
      )}
    </div>
  </li>
);

function JournalFile({ c }: { c: CloseCheck }) {
  const gate = journalGate(c.status);
  if (c.before_start) return <CardNote>Bulan ini masih pratinjau. Jurnalnya tidak ikut diekspor.</CardNote>;
  if (c.running) return <CardNote>Jurnalnya bisa diunduh setelah bulan ini selesai dan dikunci.</CardNote>;
  if (!c.locked) return <CardNote>Kunci bulannya dulu, supaya angka di berkas tidak berubah lagi.</CardNote>;
  if (gate.kind === "open") return <a href={journalHref(monthDays(c.period))} className={button}><Download aria-hidden="true" className="size-4" />Unduh Jurnal (CSV)</a>;
  return (
    <>
      <CardNote>{gate.kind === "blocked" ? `${gate.reason}. ${gate.unblock}.` : "Status buku besar belum tersedia."}</CardNote>
      {gate.kind === "blocked" && gate.href && <Link href={gate.href} className={button}>Lihat Syaratnya<ChevronRight aria-hidden="true" className="size-4" /></Link>}
    </>
  );
}

async function Body({ searchParams }: Props) {
  const { bulan } = await searchParams;
  const x = await loadClose(typeof bulan === "string" ? bulan : undefined);
  if (x.kind === "redirect") redirect(x.to);
  if (x.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "tutup bulan", page: PATH, roles: [...READERS] as Role[], role: x.role }} />;
  const { c, ctx, now } = x;
  const name = monthName(c.period);
  const items = checkItems(c);
  const lock = lockState(c, items);
  const count = (s: CheckState) => items.filter((i) => i.state === s).length;
  const said = [count("block") && `${count("block")} menahan kunci`, count("warn") && `${count("warn")} perlu diperiksa`, count("done") && `${count("done")} beres`].filter(Boolean).join(", ");
  return (
    <ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "rows" }}
      toolbar={(
        <form method="get" action={PATH} aria-label="Pilih bulan" className={FILTER_FORM}>
          <label className="w-48 max-w-full"><span className="sr-only">Bulan</span><FormMonthPicker key={c.period} name="bulan" defaultValue={c.period} max={now} /></label>
          <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Terapkan</button>
        </form>
      )}>
      <FormColumns side={(
        <>
          <SectionCard id="kunci" title={lock.kind === "locked" ? `${name} sudah dikunci` : `Kunci ${name}`} description="Bulan yang dikunci tidak menerima jurnal lagi. Transaksi yang terlambat masuk ke bulan terbuka berikutnya, dengan rujukan ke bulan aslinya.">
            {lock.kind !== "ready" && (
              <div role="status" className="grid min-w-0 gap-2">
                {lock.kind === "locked" && <span><StatusBadge tone="locked">Sudah dikunci</StatusBadge></span>}
                <p className="m-0 max-w-[65ch] text-sm [overflow-wrap:anywhere]">{lock.text}</p>
              </div>
            )}
            {lock.kind === "ready" && !c.status.activated && <p className={muted}>Buku masih pratinjau. Kalau bulan ini dikunci, buku resmi hanya dapat dimulai dari bulan sesudahnya.</p>}
            {c.role === "finance" && !c.running && <LockForm key={c.period} ctx={ctx} period={c.period} ask={lock.kind === "ready" ? lock.ask : null} />}
          </SectionCard>
          {c.role === "finance" && (
            <SectionCard id="file" title="Jurnal untuk akuntan" description="Berkas CSV berisi tanggal, cabang, akun, debit, kredit, dan referensi. Tidak ada data pasien di dalamnya.">
              <JournalFile c={c} />
            </SectionCard>
          )}
        </>
      )}>
        <SectionCard id="periksa" title={`Yang diperiksa untuk ${name}`} description={c.running ? `Sampai ${day(c.today)}: ${said}. Selesaikan sekarang supaya bulan ini cepat ditutup.` : `${said}.`}>
          <ul aria-label="Daftar periksa" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">{items.map((i) => <Item key={i.id} i={i} />)}</ul>
        </SectionCard>
      </FormColumns>
    </ListPage>
  );
}

export default function TutupBulanPage({ searchParams }: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
