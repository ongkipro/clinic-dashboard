// Hari Ini (UX-6, PR-7, T-047; 19:52): one branch's day. "Belum dibayar" first when non-empty (each row opens Kasir › Tagihan Terbuka of
// the branch, where the issued tagihan that still owes is paid), then "Belum datang" (today's appointments not yet arrived, with Pasien
// Datang; those whose check-in opens later stay closed under "Datang nanti"), "Sedang berjalan" (open visits; one left open since an earlier
// day says so) and, closed, "Selesai", with VisitTrack and the one blocker. Above them the day card. A row has one main step (labels.ts mainStep),
// the others behind "..."; a blocked Tutup Kunjungan stands there with its reason (PR-15). A row that was worked on keeps its place (board.tsx).
// Filters Semua · Sedang Berjalan · Belum Bayar · Selesai. Panggil lives on Antrean (the queue number and the room); Tagih on Kasir. The board refreshes itself every 30 s (19:39 "Papan Klinik (live)"). Names and MRNs
// only: no diagnosis or photos.
import { cn } from "cn";
import { CalendarDays, ChartColumn, Megaphone, Package, ReceiptText, UserPlus, UserRound, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { HariTenangScene } from "../../../components/art/scenes";
import { DayCard } from "../../../components/dashboard/day-card";
import { BranchSelect } from "../../../components/shell/branch-select";
import type { HeaderLink } from "../../../components/templates/header-menu";
import { RowMenu, WorkRow } from "../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { Announcement, Announcer } from "../../../components/ui/announcer";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge } from "../../../components/ui/status-badge";
import { VisitTrack } from "../../../components/visit-track/visit-track";
import { BLOCKER_COPY, closeBlocker, STEP_COLUMNS, trackStates, unpaid, type Visit } from "../../../modules/visits/visits";
import { ArrivalBadges } from "../antrean/badges";
import { PURPOSE } from "../antrean/labels";
import { Empty } from "../jadwal/daftar/view";
import { dayLabel as shortDay, localDate } from "../jadwal/labels";
import { READERS as KASIR_READERS } from "../kasir/labels";
import { Board, type BoardRow } from "./board";
import { BOARD, loadHariIni } from "./data";
import { CheckIn, CloseVisit, Refresh, VisitMenu } from "./forms";
import { beingSeen, billPage, boardBlocker, dayLabel, mainStep, time, type View, VIEWS, ZONE } from "./labels";
import { READERS } from "./ringkasan/load";

export const metadata: Metadata = { title: "Hari Ini — Clinic Dashboard" };
type Q = { cabang?: string; tampilan?: string };
const step = cn(buttonVariants({ variant: "secondary", size: "sm" }), "no-underline");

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

const HEAD = { title: "Hari Ini", subtitle: "Pasien yang datang hari ini dan langkah berikutnya." };
async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadHariIni(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} state={{ kind: "permission", object: "papan Hari Ini", page: "/hari-ini", roles: [...BOARD] as Role[] }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  const tz = p.board.timezone;
  const zone = ZONE[tz] ?? "";
  const view: View = q.tampilan && Object.hasOwn(VIEWS, q.tampilan) ? (q.tampilan as View) : "semua";
  const role = p.ctx.r;
  const wide = role === "owner" || role === "admin_pusat";
  const cabang = (path: string) => (wide ? `${path}?${new URLSearchParams({ cabang: p.branch.id })}` : path);
  // Kasir is read by owner, manager and FO/cashier (kasir_reader; Admin Pusat reads this board but not the cashier): only they get the link.
  const pays = KASIR_READERS.has(role);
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
  // The board also holds visits left open since an earlier day: their time alone would read as today's.
  const since = (v: Visit) => { const d = localDate(v.checkedInAt, tz); return d === p.board.today ? null : shortDay(d); };
  const label = (v: Visit) => `${v.patientName} ${time(v.startsAt ?? v.checkedInAt, tz)}`;
  const EMPTY: Record<View, string> = {
    semua: "Belum ada janji atau kunjungan hari ini.", menunggu: "Tidak ada kunjungan yang sedang berjalan.",
    "belum-bayar": "Tidak ada kunjungan yang belum dibayar.", selesai: "Belum ada kunjungan yang selesai hari ini.",
  };

  // Tagih: the patient's own bill, issued or still to make, never a list to search again (labels.ts billPage).
  const tagih = (v: Visit) => (pays ? billPage(v) : null);
  const ready = shownArrivals.filter((a) => now >= a.checkInFrom.getTime());
  const later = shownArrivals.filter((a) => now < a.checkInFrom.getTime());
  const pages = (patientId: string, appointmentId: string | null): HeaderLink[] => [
    { label: "Buka Data Pasien", href: `/pasien/${patientId}`, icon: <UserRound />, record: true },
    ...(appointmentId ? [{ label: "Buka Janji", href: `/jadwal/${appointmentId}`, icon: <CalendarDays />, record: true }] : []),
  ];
  // What to ask at the desk stands on the row before and after Pasien Datang, so the row keeps its height too.
  const asks = (patientId: string, name: string) => (p.facts?.missing[patientId]?.length ? <ArrivalBadges named patientId={patientId} name={name} missing={p.facts.missing[patientId]} openPack={p.openPack} /> : null);
  const arrivalRow = (a: (typeof arrivals)[number]) => {
    const due = now >= a.checkInFrom.getTime();
    const ask = asks(a.patientId, a.patientName);
    return (
      <WorkRow key={a.id} work={a.id} person name={a.patientName} lead={`${time(a.startsAt, tz)} ${zone}`} detail={[a.patientMrn, a.serviceName, p.late[a.id] && `terlambat, ditunggu ${time(p.late[a.id], tz)}`].filter(Boolean).join(" · ")}
        badge={<StatusBadge tone={a.state === "confirmed" ? "success" : "neutral"}>{a.state === "confirmed" ? "Dikonfirmasi" : "Terjadwal"}</StatusBadge>}
        next={<CheckIn ctx={p.ctx} id={a.id} label={`${a.patientName} ${time(a.startsAt, tz)}`} ready={due} missing={p.facts?.missing[a.patientId]} />}
        more={<RowMenu label={`Tindakan lain untuk ${a.patientName} ${time(a.startsAt, tz)}`} links={pages(a.patientId, a.id)} />}>
        {ask || !due ? (
          <div className="grid min-w-0 gap-1">
            {!due && <p id={`${a.id}-from`} className="m-0 text-xs text-muted-foreground">{`Bisa dicatat datang mulai ${time(a.checkInFrom, tz)} ${zone}.`}</p>}
            {ask}
          </div>
        ) : null}
      </WorkRow>
    );
  };
  const bar = "@max-[44rem]:max-w-[18.5rem]";
  const rowId = (v: Visit) => v.appointmentId ?? v.id; // the row of an appointment stays the same row when its patient came
  const visitRow = (v: Visit): BoardRow => {
    const track = trackStates(settled(v));
    const t = { ...track, blocker: boardBlocker(v, track.blocker, BLOCKER_COPY.pending_dispensing) };
    const cb = v.closedAt ? null : closeBlocker(v);
    // paid here, or a package session held for this visit, and not done yet: the treatment is still to come
    const held = !v.closedAt && (p.undone.includes(v.id) || p.facts?.visits[v.id]?.package === "reserved") && v.treatment !== "done";
    const doing = !v.closedAt && !t.blocker ? (held && v.doctor === "done" && v.treatment === "not_started" ? "Menunggu: Tindakan" : nextStep(v)) : null;
    const bill = v.closedAt ? null : tagih(v);
    const before = since(v);
    const fact = p.facts?.visits[v.id];
    const why = fact?.service ?? PURPOSE[fact?.purpose ?? ""];
    const ticket = p.numbers[v.id];
    const main = v.closedAt ? null : mainStep({ bill: bill !== null, blocked: cb !== null, paid: v.payment === "done", list: ticket?.list, seen: beingSeen(v) || held, sale: v.id in p.sales });
    const of = <span className="sr-only">{` ${label(v)}`}</span>;
    const next = main === "tagih" ? <Link href={bill!} className={step}>Tagih{of}</Link>
      : main === "jual" ? <Link href={p.sales[v.id]} className={step}>Jual Paket{of}</Link>
      : main === "panggil" ? <Link href={`${queue}#${ticket.list}`} className={step}>Panggil{of}</Link>
      : main === "tutup" ? <CloseVisit ctx={p.ctx} id={v.id} label={label(v)} />
      : null;
    const more = v.closedAt ? <RowMenu label={`Tindakan lain untuk ${label(v)}`} links={pages(v.patientId, v.appointmentId)} /> : (
      <VisitMenu ctx={p.ctx} id={v.id} label={label(v)} close={main === "tutup" ? "step" : { blocker: cb ? BLOCKER_COPY[cb] : null }}
        links={[
          ...(bill && main !== "tagih" ? [{ label: "Tagih", href: bill, icon: <ReceiptText /> }] : []),
          ...(p.sales[v.id] && main !== "jual" ? [{ label: "Jual Paket", href: p.sales[v.id], icon: <Package /> }] : []),
          ...(ticket && main !== "panggil" ? [{ label: "Buka Antrean", href: `${queue}#${ticket.list}`, icon: <Megaphone /> }] : []),
          ...pages(v.patientId, v.appointmentId),
        ]} />
    );
    const row = (
      <WorkRow key={v.id} work={rowId(v)} person name={v.patientName} href={`/pasien/${v.patientId}`} detail={why ? `${v.patientMrn} · ${why}` : v.patientMrn}
        // The queue number of the visit (DEC-058, shown large: UX-6), then the appointment time (or the walk-in's arrival); the arrival of
        // a booked patient is in the badge only.
        // Under 52rem it stands on its own line, so the name and the badge keep the width of the row.
        lead={(
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 @max-[52rem]:w-[calc(100cqw-32px)]">
            {ticket && <span className="text-xl font-bold leading-7"><span className="sr-only">Nomor antrean </span>{ticket.number}</span>}
            <span>{before && `${before} · `}{time(v.startsAt ?? v.checkedInAt, tz)} {zone}</span>
          </span>
        )}
        badge={v.closedAt
          ? <StatusBadge tone="success">Selesai</StatusBadge>
          : before ? <StatusBadge tone="warning">Belum ditutup dari hari sebelumnya</StatusBadge>
          : <StatusBadge tone="warning">{v.startsAt ? `Datang ${time(v.checkedInAt, tz)}` : "Datang tanpa janji"}</StatusBadge>}
        // One main step (labels.ts). A visit without a number (left open since an earlier day) is not on today's Antrean, so there is
        // nobody to call there. What waits for somebody else (medicine, a treatment) is written under the track.
        next={next} more={more}
      >
        {/* On a phone the track is held under its 19rem, where it is one short bar that names the current step instead of ten labels. */}
        <div className="grid min-w-0 gap-1">
          {t.blocker ? <VisitTrack states={t.states} blocker={t.blocker} className={bar} /> : <VisitTrack states={t.states} className={bar} />}
          {doing && <p className="m-0 text-sm text-muted-foreground @max-[44rem]:sr-only">{doing}</p>}
          {!v.closedAt && fact && <ArrivalBadges patientId={v.patientId} name={v.patientName} missing={p.facts?.missing[v.patientId]} pack={fact.package} openPack={p.openPack} />}
        </div>
      </WorkRow>
    );
    // The same patient in the list Belum datang, right after Pasien Datang: the appointment's line, with the number and the next step.
    const came = v.startsAt && !v.closedAt && !before ? (
      <WorkRow key={v.id} work={rowId(v)} person name={v.patientName} lead={`${time(v.startsAt, tz)} ${zone}`} detail={[v.patientMrn, why, ticket && `nomor antrean ${ticket.number}`].filter(Boolean).join(" · ")}
        badge={<StatusBadge tone="success">Sudah datang</StatusBadge>} next={next} more={more}>
        {asks(v.patientId, v.patientName)}
      </WorkRow>
    ) : undefined;
    return { row, came };
  };
  const owedRow = (v: Visit) => (
    <WorkRow key={v.id} person name={v.patientName} detail={`${v.patientMrn} · datang ${since(v) ? `${since(v)} · ` : ""}${time(v.checkedInAt, tz)} ${zone}`}
      next={tagih(v)
        ? <Link href={tagih(v)!} className={step}>Buka Tagihan<span className="sr-only">{` ${v.patientName}`}</span></Link>
        : <p className="m-0 text-xs text-muted-foreground">Tagihan dibayar di Kasir.</p>} />
  );
  // Every row of the day, also the ones this view does not list: a row that is closed here keeps its place until the next filter.
  const rows: Record<string, BoardRow> = Object.fromEntries([
    ...shownOwed.map((v) => [`o:${v.id}`, { row: owedRow(v) }]),
    ...arrivals.map((a) => [a.id, { row: arrivalRow(a) }]),
    ...visits.map((v) => [rowId(v), visitRow(v)]),
  ]);
  const groups = {
    owed: shownOwed.map((v) => `o:${v.id}`), ready: ready.map((a) => a.id), later: later.map((a) => a.id),
    open: shownOpen.map(rowId), closed: shownClosed.map(rowId),
  };
  const coming = arrivals.filter((a) => a.startsAt.getTime() >= now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];

  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Announcer>
      <Refresh />
      <PageTitle title="Hari Ini" subtitle={`${p.branch.name} · ${dayLabel(p.board.today)}`}
        action={{ label: "Pasien Datang tanpa janji", href: `${queue}${wide ? "&" : "?"}aksi=datang#datang`, icon: <UserPlus /> }}
        secondary={[
          ...(summary ? [{ label: "Ringkasan Shift", href: summary, icon: <ChartColumn /> }] : []),
          ...(role === "fo_cashier" ? [{ label: "Bertugas Hari Ini", href: `/jadwal/bertugas?${new URLSearchParams({ cabang: p.branch.id })}`, icon: <Users /> }] : []),
        ]} />
      <Announcement quiet />
      <nav aria-label="Cabang dan tampilan" className="flex min-w-0 flex-wrap items-center gap-2">
        <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/hari-ini" />
        <LinkTabs
          label="Tampilan"
          items={(Object.keys(VIEWS) as View[]).map((v) => ({ label: VIEWS[v], href: href(v), active: view === v }))}
        />
      </nav>
      {!p.facts && !nothingToday && <p role="status" className="m-0 text-xs text-muted-foreground">Kelengkapan data dan paket pasien belum bisa dimuat. Muat ulang halaman.</p>}
      {nothingToday ? (
        <Empty art={<HariTenangScene />} message={EMPTY.semua} />
      ) : (
        <>
          <DayCard done={closed.length} all={visits.length + arrivals.length} line={`${open.length} sedang berjalan · ${arrivals.length} belum datang`}
            next={coming ? `${time(coming.startsAt, tz)} ${coming.patientName}` : "Tidak ada lagi hari ini"} />
          <Board key={`${p.branch.id}|${view}`} groups={groups} rows={rows} unfolded={view === "selesai"} empty={<Empty message={EMPTY[view]} action={{ label: "Hapus Filter", href: href("semua") }} />} />
        </>
      )}
      </Announcer>
    </main>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <Suspense fallback={<ListPage {...HEAD} state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
