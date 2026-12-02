// Hari Ini (UX-6, PR-7, T-047; 19:52): one branch's day. "Belum dibayar" first when non-empty (each row opens Kasir › Tagihan Terbuka of
// the branch, where the issued tagihan that still owes is paid), then "Belum datang" (today's appointments not yet arrived, with Pasien
// Datang) and "Kunjungan" (open visits first, today's closed ones collapsed under "Selesai") with VisitTrack and the one blocker; Tutup
// Kunjungan is disabled with the blocker named (PR-15). Filters Semua · Sedang Berjalan · Belum Bayar · Selesai. Panggil lives on Antrean
// (the queue number and the room); Tagih on Kasir. The board refreshes itself every 30 s (19:39 "Papan Klinik (live)"). Names and MRNs
// only: no diagnosis or photos.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../components/templates/templates";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { EmptyState, LoadingList, PermissionState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { VisitTrack } from "../../../components/visit-track/visit-track";
import { BLOCKER_COPY, closeBlocker, STEP_COLUMNS, trackStates, unpaid, type Visit } from "../../../modules/visits/visits";
import { READERS as KASIR_READERS } from "../kasir/labels";
import { loadHariIni } from "./data";
import { CheckIn, CloseVisit, Refresh } from "./forms";
import { dayLabel, time, type View, VIEWS, ZONE } from "./labels";
import { READERS } from "./ringkasan/load";

export const metadata: Metadata = { title: "Hari Ini — Clinic Dashboard" };
type Q = { cabang?: string; tampilan?: string };
const muted = "m-0 text-xs text-muted-foreground";
const link = "inline-flex min-h-[32px] max-md:min-h-[44px] items-center rounded-lg px-3 text-sm font-medium text-primary hover:bg-accent";
const plain = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";
const card = "@container grid min-w-0 gap-2.5 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";

// A closed visit's untouched steps did not apply to it (visit_close refuses an unpaid bill, a pending dispense or treatment): the track
// draws them as "tidak perlu" (dashed), so a finished visit never looks unpaid. Since 0144 visit_close stores them as not_needed; this
// only covers visits closed before it (a closed visit is final, so they are not rewritten). Open visits keep the stored states.
const settled = (v: Visit): Visit =>
  v.closedAt ? { ...v, ...Object.fromEntries(STEP_COLUMNS.filter((c) => v[c] === "not_started").map((c) => [c, "not_needed"])) } : v;
// The step an open visit is at, in the track's own words, when no blocker is written under it: the step in progress, or the step after
// the last finished one. lazy: only up to Bayar — after payment a not-started step may simply not apply (no medicine to hand over) and the
// row cannot tell; marking skipped steps not_needed is the database's job (visit step writers, R3).
const STEP_WORD: Record<(typeof STEP_COLUMNS)[number], string> = {
  intake: "Pendampingan", doctor: "Dokter", selection: "Pilihan", consent: "Persetujuan", payment: "Bayar",
  preparation: "Persiapan", treatment: "Tindakan", dispensing: "Serahkan",
};
function nextStep(v: Visit): string | null {
  const now = STEP_COLUMNS.find((c) => v[c] === "in_progress");
  if (now) return `Sedang berjalan: ${STEP_WORD[now]}`;
  const last = STEP_COLUMNS.reduce((i, c, j) => (v[c] === "done" ? j : i), -1);
  const after = STEP_COLUMNS.slice(last + 1, STEP_COLUMNS.indexOf("payment") + 1).find((c) => v[c] === "not_started");
  return after ? `Menunggu: ${STEP_WORD[after]}` : null;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-5">{children}</main>;
}
function Section({ id, title, count, children }: { id: string; title: string; count: number; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="grid min-w-0 gap-2.5 scroll-mt-20">
      <h2 id={`${id}-h`} className="m-0 text-base font-semibold text-foreground">{title} <span className="font-normal text-muted-foreground">({count})</span></h2>
      {children}
    </section>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadHariIni(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <Shell><PageTitle title="Hari Ini" /><PermissionState object="papan Hari Ini" /></Shell>;
  if (p.kind === "no-branch") return <Shell><PageTitle title="Hari Ini" /><EmptyState message="Belum ada cabang yang dapat Anda buka." /></Shell>;
  const tz = p.board.timezone;
  const zone = ZONE[tz] ?? "";
  const view: View = q.tampilan && Object.hasOwn(VIEWS, q.tampilan) ? (q.tampilan as View) : "semua";
  const role = p.ctx.r;
  const wide = role === "owner" || role === "admin_pusat";
  const cabang = (path: string) => (wide ? `${path}?${new URLSearchParams({ cabang: p.branch.id })}` : path);
  // Kasir is read by owner, manager and FO/cashier (kasir_reader; Admin Pusat reads this board but not the cashier): only they get the link.
  const payTo = KASIR_READERS.has(role) ? cabang("/kasir/terbuka") : null;
  // Antrean (queue numbers, Panggil) for the four board roles; Owner and Admin Pusat pick the branch there.
  const queue = cabang("/antrean");
  // Ringkasan Shift (PR-33c, T-111): the roles its readers admit (kasir_reader and visits_today), the owner naming the branch it looks at.
  const summary = (READERS as readonly string[]).includes(role) ? (role === "owner" ? `/hari-ini/ringkasan?${new URLSearchParams({ cabang: p.branch.id })}` : "/hari-ini/ringkasan") : null;
  const href = (v: View) => `/hari-ini?${new URLSearchParams({ cabang: p.branch.id, ...(v === "semua" ? {} : { tampilan: v }) })}`;
  const now = p.board.now.getTime();
  const { visits, arrivals } = p.board;
  const open = visits.filter((v) => v.closedAt === null);
  const closed = visits.filter((v) => v.closedAt !== null);
  const owed = visits.filter(unpaid);
  const shownOwed = view === "semua" || view === "belum-bayar" ? owed : [];
  const shownArrivals = view === "semua" ? arrivals : [];
  const shownOpen = view === "semua" || view === "menunggu" ? open : [];
  const shownClosed = view === "semua" || view === "selesai" ? closed : [];
  const nothingToday = visits.length === 0 && arrivals.length === 0;
  const filteredEmpty = !nothingToday && shownOwed.length + shownArrivals.length + shownOpen.length + shownClosed.length === 0;
  const label = (v: Visit) => `${v.patientName} ${time(v.startsAt ?? v.checkedInAt, tz)}`;
  const EMPTY: Record<View, string> = {
    semua: "Belum ada janji atau kunjungan hari ini.", menunggu: "Tidak ada kunjungan yang sedang berjalan.",
    "belum-bayar": "Tidak ada kunjungan yang belum dibayar.", selesai: "Belum ada kunjungan yang selesai hari ini.",
  };

  // Tagih: an issued tagihan that still owes → Tagihan Terbuka; a confirmed selection not billed yet → Kasir › Siap Ditagih (kasir_queue lists
  // open visits with selection done and no issued tagihan, 0095); otherwise there is nothing to bill yet.
  const tagih = (v: Visit) => (!payTo ? null : unpaid(v) ? payTo : v.selection === "done" && v.payment === "not_started" ? cabang("/kasir") : null);
  const visitRow = (v: Visit) => {
    const t = trackStates(settled(v));
    const cb = v.closedAt ? null : closeBlocker(v);
    const step = !v.closedAt && !t.blocker ? nextStep(v) : null;
    const bill = v.closedAt ? null : tagih(v);
    return (
      <li key={v.id} className={card}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {/* The queue number of the visit (DEC-058, shown large: UX-6), then the appointment time (or the walk-in's arrival); the arrival
              of a booked patient is in the badge only. */}
          {p.numbers[v.id] && <span className="text-2xl font-bold leading-8 tabular-nums"><span className="sr-only">Nomor antrean </span>{p.numbers[v.id]}</span>}
          <span className="font-semibold tabular-nums">{time(v.startsAt ?? v.checkedInAt, tz)} {zone}</span>
          {v.closedAt
            ? <StatusBadge tone="success">Selesai</StatusBadge>
            : <StatusBadge tone="warning">{v.startsAt ? `Datang ${time(v.checkedInAt, tz)}` : "Datang tanpa janji"}</StatusBadge>}
        </div>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <Link href={`/pasien/${v.patientId}`} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--label)] underline-offset-2 hover:underline">{v.patientName}</Link>
          <span className={muted}> · {v.patientMrn}</span>
        </span>
        {t.blocker ? <VisitTrack states={t.states} blocker={t.blocker} /> : <VisitTrack states={t.states} />}
        {step && <p className="m-0 text-sm text-muted-foreground">{step}</p>}
        {!v.closedAt && (
          <div className="flex min-w-0 flex-wrap items-start gap-x-4">
            <Link href={`${queue}#menunggu`} className={plain}>Panggil<span className="sr-only">{` ${label(v)}`}</span></Link>
            {bill && <Link href={bill} className={plain}>Tagih<span className="sr-only">{` ${label(v)}`}</span></Link>}
            <CloseVisit ctx={p.ctx} id={v.id} label={label(v)} blocker={cb ? BLOCKER_COPY[cb] : null} />
          </div>
        )}
      </li>
    );
  };

  return (
    <Shell>
      <Refresh />
      <PageTitle title="Hari Ini" subtitle={`${p.branch.name} · ${dayLabel(p.board.today)}`} />
      <nav aria-label="Cabang, tampilan dan tautan" className="flex min-w-0 flex-wrap items-center gap-3">
        {/* The in-page branch tabs only when the header switcher says "Semua Cabang"; otherwise the switcher names the branch. */}
        {p.branches.length > 1 && p.ctx.b === "" && (
          <LinkTabs
            label="Cabang"
            items={p.branches.map((b) => ({ label: b.name, href: `/hari-ini?cabang=${b.id}`, active: b.id === p.branch.id }))}
          />
        )}
        <LinkTabs
          label="Tampilan"
          items={(Object.keys(VIEWS) as View[]).map((v) => ({ label: VIEWS[v], href: href(v), active: view === v }))}
        />
        <Link href={`${queue}#datang`} className={link}>Pasien Datang tanpa janji</Link>
        {summary && <Link href={summary} className={link}>Ringkasan Shift</Link>}
      </nav>
      {nothingToday ? (
        <EmptyState message={EMPTY.semua} />
      ) : filteredEmpty ? (
        <div className="grid min-w-0 gap-2">
          <EmptyState message={EMPTY[view]} />
          <div><Link className={link} href={href("semua")}>Hapus Filter</Link></div>
        </div>
      ) : (
        <>
          {shownOwed.length > 0 && (
            <Section id="belum-dibayar" title="Belum dibayar" count={shownOwed.length}>
              <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
                {shownOwed.map((v) => (
                  <li key={v.id} className={card}>
                    <span className="min-w-0 [overflow-wrap:anywhere]"><strong>{v.patientName}</strong> <span className={muted}>· {v.patientMrn} · datang {time(v.checkedInAt, tz)} {zone}</span></span>
                    {payTo
                      ? <Link href={payTo} className={`${plain} justify-self-start`}>Buka Tagihan Terbuka<span className="sr-only">{` ${v.patientName}`}</span></Link>
                      : <p className={muted}>Tagihan dibayar di Kasir.</p>}
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {shownArrivals.length > 0 && (
            <Section id="belum-datang" title="Belum datang" count={shownArrivals.length}>
              <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
                {shownArrivals.map((a) => (
                  <li key={a.id} className={card}>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-semibold tabular-nums">{time(a.startsAt, tz)} {zone}</span>
                      <StatusBadge tone={a.state === "confirmed" ? "success" : "neutral"}>{a.state === "confirmed" ? "Dikonfirmasi" : "Terjadwal"}</StatusBadge>
                    </div>
                    <span className="min-w-0 [overflow-wrap:anywhere]"><strong>{a.patientName}</strong> <span className={muted}>· {a.patientMrn} · {a.serviceName}</span></span>
                    <CheckIn ctx={p.ctx} id={a.id} branch={p.branch.id} label={`${a.patientName} ${time(a.startsAt, tz)}`} ready={now >= a.checkInFrom.getTime()} from={`${time(a.checkInFrom, tz)} ${zone}`} />
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {shownOpen.length > 0 && (
            <Section id="kunjungan" title="Sedang berjalan" count={shownOpen.length}>
              <ul className="m-0 grid min-w-0 list-none gap-2 p-0">{shownOpen.map(visitRow)}</ul>
            </Section>
          )}
          {shownClosed.length > 0 && (
            <details id="selesai" className="min-w-0 scroll-mt-20" open={view === "selesai"}>
              <summary className="flex min-h-[var(--target)] cursor-pointer items-center gap-1 text-base font-semibold text-foreground">Selesai <span className="font-normal text-muted-foreground">({shownClosed.length})</span></summary>
              <ul className="m-0 mt-2.5 grid min-w-0 list-none gap-2 p-0">{shownClosed.map(visitRow)}</ul>
            </details>
          )}
        </>
      )}
    </Shell>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <Suspense fallback={<Shell><PageTitle title="Hari Ini" /><LoadingList label="Memuat papan Hari Ini" /></Shell>}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
