// Antrean (UX-6 ▸ Antrean, 19:54, PR-71, T-048): today's numbers of one branch, shown under the title
// (PR-84). Menunggu first (number large, Panggil with a room, Lewati), then Dipanggil, Dilewati, Selesai.
// "Pasien Datang tanpa janji" opens a walk-in visit with the next number; Pendaftaran Pasien for a new
// patient. Manager, Owner and Admin Pusat pair and revoke the branch's TV displays (numbers only).
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { EmptyState, LoadingList, PermissionState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { Ticket } from "../../../modules/visits/queue/queue";
import { DISPLAY, loadAntrean, REGISTRARS } from "./data";
import { Announcement, PairDisplay, QueueAnnouncer, RevokeDisplay, TicketActions, WalkIn } from "./forms";
import { dayLabel, STATE, time, ZONE } from "./labels";

export const metadata: Metadata = { title: "Antrean — Clinic Dashboard" };
type Q = { cabang?: string; aksi?: string };
const muted = "m-0 text-xs text-muted-foreground";
const card = "grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-3.5 shadow-xs";

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-5">{children}</main>;
}
function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="grid min-w-0 gap-2.5 scroll-mt-24">
      <h2 id={`${id}-h`} className="m-0 text-base font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadAntrean(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <Shell><PageTitle title="Antrean" /><PermissionState object="antrean" /></Shell>;
  if (p.kind === "no-branch") return <Shell><PageTitle title="Antrean" /><EmptyState message="Pilih cabang aktif di Saya › Ganti Cabang untuk membuka antreannya." /></Shell>;
  const tz = p.board.timezone;
  const zone = ZONE[tz] ?? "";
  const named = p.pickBranch ? p.branch.id : null;
  const by = (s: Ticket["state"]) => p.board.tickets.filter((t) => t.state === s);
  const row = (t: Ticket) => (
    <li key={t.id} className={card}>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <span className="text-2xl font-bold leading-8 tabular-nums">{t.number}</span>
        <StatusBadge tone={STATE[t.state].tone}>{STATE[t.state].label}</StatusBadge>
        {t.roomName && <span className={muted}>{t.roomName}{t.calledAt ? ` · ${time(t.calledAt, tz)} ${zone}` : ""}</span>}
      </div>
      <span className="min-w-0 [overflow-wrap:anywhere]"><strong>{t.patientName}</strong> <span className={muted}>· {t.patientMrn} · {t.kind === "walk_in" ? "tanpa janji" : "dengan janji"}</span></span>
      <TicketActions ctx={p.ctx} ticket={t.id} label={`${t.number} ${t.patientName}`} rooms={p.board.rooms} room={t.roomId} state={t.state} />
    </li>
  );
  const groups: [string, string, Ticket[]][] = [["menunggu", "Menunggu", by("waiting")], ["dipanggil", "Dipanggil", by("called")], ["dilewati", "Dilewati", by("skipped")]];
  const done = by("done");
  return (
    <Shell>
      <QueueAnnouncer>
        <PageTitle title="Antrean" subtitle={`${p.branch.name} · ${dayLabel(p.board.today)}`} />
        <Announcement />
        {p.pickBranch && p.branches.length > 1 && (
          <LinkTabs
            label="Cabang"
            ariaCurrent="page"
            items={p.branches.map((b) => ({ label: b.name, href: `/antrean?cabang=${b.id}`, active: b.id === p.branch.id }))}
          />
        )}
        <Section id="datang" title="Pasien Datang tanpa janji">
          <div className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
            <WalkIn ctx={p.ctx} branch={named} focus={q.aksi === "datang"} register={REGISTRARS.includes(p.role)} />
            <p className={muted}>{REGISTRARS.includes(p.role)
              ? "Pasien baru? Daftarkan dulu di Pendaftaran Pasien. Pasien dengan janji dicatat datang di Hari Ini dan langsung mendapat nomor."
              : "Pasien baru didaftarkan oleh FO atau CS Pusat. Pasien dengan janji dicatat datang di Hari Ini dan langsung mendapat nomor."}</p>
            <div className="flex min-w-0 flex-wrap gap-2">
              {REGISTRARS.includes(p.role) && <Link className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")} href="/pasien/baru">Pendaftaran Pasien</Link>}
              <Link className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")} href="/hari-ini">Hari Ini</Link>
            </div>
          </div>
        </Section>
        {p.board.tickets.length === 0
          ? <EmptyState message="Belum ada nomor antrean hari ini." />
          : (
            <>
              {groups.filter(([, , xs]) => xs.length > 0).map(([id, title, xs]) => (
                <Section key={id} id={id} title={`${title} (${xs.length})`}>
                  <ul className="m-0 grid min-w-0 list-none gap-2 p-0">{xs.map(row)}</ul>
                </Section>
              ))}
              {/* finished tickets take no card each: one collapsed line per number */}
              {done.length > 0 && (
                <details id="selesai" className="min-w-0 scroll-mt-24">
                  <summary className="flex min-h-[var(--target)] cursor-pointer items-center text-base font-semibold text-foreground">{`Selesai (${done.length})`}</summary>
                  <ul className="m-0 mt-2.5 grid min-w-0 list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
                    {done.map((t) => (
                      <li key={t.id} className="flex min-w-0 flex-wrap items-baseline gap-x-3 px-4 py-2.5">
                        <span className="font-semibold tabular-nums">{t.number}</span>
                        <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{t.patientName} <span className={muted}>{`· ${t.patientMrn}`}</span></span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        {DISPLAY.includes(p.role) && (
          <Section id="layar" title="Layar TV">
            <div className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
              <p className={muted}>Layar menampilkan nomor dan ruang saja, tanpa nama pasien.</p>
              {p.board.displays.length > 0 && (
                <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
                  {p.board.displays.map((d) => (
                    <li key={d.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <span>{d.label} <span className={muted}>· dipasangkan {time(d.createdAt, tz)} {zone}</span></span>
                      <RevokeDisplay ctx={p.ctx} display={d.id} label={d.label} />
                    </li>
                  ))}
                </ul>
              )}
              <PairDisplay ctx={p.ctx} branch={named} />
            </div>
          </Section>
        )}
      </QueueAnnouncer>
    </Shell>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <Suspense fallback={<Shell><PageTitle title="Antrean" /><LoadingList label="Memuat antrean" /></Shell>}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
