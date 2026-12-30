// Hari Ini (UX-6, PR-7, T-047; 19:52): one branch's day. "Belum dibayar" first when non-empty (each row opens Kasir › Tagihan Terbuka of
// the branch, where the issued tagihan that still owes is paid), then "Belum datang" (today's appointments not yet arrived, with Pasien
// Datang; those whose check-in opens later stay closed under "Datang nanti"), "Sedang berjalan" (open visits of today; those left open since an
// earlier day have their own closed list under them) and, closed, "Selesai". One field looks for a patient on the board. A visit is one short row: number, name, the step in words, a thin bar, what it waits for, one button; pressing
// the row opens the ten steps in place, one visit at a time (visit-track/visit-line.tsx, DECIDED-q-ux UX-1). Above them the day card. A row has one main step (labels.ts mainStep),
// the others behind "..."; a blocked Tutup Kunjungan stands there with its reason (PR-15). A row that was worked on keeps its place (board.tsx).
// Filters Semua · Sedang Berjalan · Belum Bayar · Selesai. Panggil lives on Antrean (the queue number and the room); Tagih on Kasir. The board refreshes itself every 30 s (19:39 "Papan Klinik (live)"). Names and MRNs
// only: no diagnosis or photos.
import { cn } from "cn";
import { CalendarDays, ChartColumn, Megaphone, Package, Phone, ReceiptText, UserPlus, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { HariTenangScene } from "../../../components/art/scenes";
import { DayCard } from "../../../components/dashboard/day-card";
import { BranchSelect } from "../../../components/shell/branch-select";
import type { HeaderLink } from "../../../components/templates/header-menu";
import { splitName } from "../../../components/shell/sidebar";
import { RowMenu, WorkRow } from "../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { Announcement, Announcer } from "../../../components/ui/announcer";
import { StatusBadge } from "../../../components/ui/status-badge";
import { OneVisitOpen, VisitLine, VisitMore } from "../../../components/visit-track/visit-line";
import { VisitTrack } from "../../../components/visit-track/visit-track";
import { BLOCKER_COPY, closeBlocker, STEP_COLUMNS, trackStates, unpaid, untouched, type Visit } from "../../../modules/visits/visits";
import { wishParts } from "../../../modules/patients/contact/words";
import { LateNow, WaitLine } from "../antrean/waiting";
import { ArrivalBadges } from "../antrean/badges";
import { PURPOSE } from "../antrean/labels";
import { Empty } from "../jadwal/daftar/view";
import { Down } from "../jadwal/terdampak/down";
import { AskedToday } from "../jadwal/permintaan-pasien/asked";
import { ChecksToday } from "../cek-online/today";
import { dayLabel as shortDay, localDate, overdue, rupiah, togetherText } from "../jadwal/labels";
import { READERS as KASIR_READERS } from "../kasir/labels";
import { Board, type BoardRow, OlderLink } from "./board";
import { AskBranch } from "../pembelian/frame";
import { BOARD, loadHariIni } from "./data";
import { CheckIn, CloseVisit, Refresh, VisitMenu } from "./forms";
import { JoinVisit } from "./join";
import { beingSeen, billPage, boardBlocker, dayLabel, mainStep, time, type View, VIEWS, ZONE } from "./labels";
import { READERS } from "./ringkasan/load";
import { standing, dayCount } from "./standing";

export const metadata: Metadata = { title: "Hari Ini" };
type Q = { cabang?: string; tampilan?: string };
const step = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");

// A closed visit's untouched steps did not apply to it (visit_close refuses an unpaid bill, a pending dispense or treatment): the track
// draws them as "tidak perlu" (dashed), so a finished visit never looks unpaid. Since 0144 visit_close stores them as not_needed; this
// only covers visits closed before it (a closed visit is final, so they are not rewritten). Open visits keep the stored states.
const settled = (v: Visit): Visit =>
  v.closedAt ? { ...v, ...Object.fromEntries(STEP_COLUMNS.filter((c) => v[c] === "not_started").map((c) => [c, "not_needed"])) } : v;

const HEAD = { title: "Hari Ini", subtitle: "Pasien yang datang hari ini dan langkah berikutnya." };
async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadHariIni(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} state={{ kind: "permission", object: "papan Hari Ini", page: "/hari-ini", roles: [...BOARD] as Role[] }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage {...HEAD} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/hari-ini" keep={q} ask="Cabang mana yang ingin dilihat?" about="Papan ini dibaca per cabang." /></ListPage>;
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
  const open = visits.filter((v) => v.closedAt === null).sort((a, b) => a.checkedInAt.getTime() - b.checkedInAt.getTime()); // as they came, so the queue numbers follow each other
  const closed = visits.filter((v) => v.closedAt !== null);
  // The board also holds visits left open since an earlier day: their time alone would read as today's, so they stand in a list of their own.
  const since = (v: Visit) => { const d = localDate(v.checkedInAt, tz); return d === p.board.today ? null : shortDay(d); };
  const older = open.filter((v) => since(v) !== null), running = open.filter((v) => since(v) === null);
  const closedToday = closed.filter((v) => since(v) === null); // the list Selesai also has an older visit that was closed today
  const shownOwed = view === "semua" || view === "belum-bayar" ? running.filter(unpaid) : [];
  const shownOlder = view === "belum-bayar" ? older.filter(unpaid) : view === "selesai" ? [] : older;
  // Still owed at this branch, besides the bill of the visit itself (a package sold without a visit, an older visit): a mark on the row, never a reason not to close (rule 43).
  const debts = (patientId: string, visitId: string | null) => (p.bills ?? []).filter((b) => b.patientId === patientId && (b.visitId === null || b.visitId !== visitId));
  const sum = (b: { owed: number }[]) => b.reduce((s, x) => s + x.owed, 0);
  const debtPage = (b: { id: string }[]) => (b.length === 1 ? `/kasir/${b[0].id}` : cabang("/kasir/terbuka"));
  const debtMark = (b: { owed: number }[]) => <StatusBadge tone="warning">{`Ada tagihan ${rupiah(sum(b))}`}</StatusBadge>;
  const debt = (patientId: string, name: string, visitId: string | null) => {
    const b = debts(patientId, visitId);
    return b.length === 0 ? null : <Link href={debtPage(b)} prefetch={false} className="inline-flex min-h-[var(--target)] items-center no-underline">{debtMark(b)}<span className="sr-only">{` ${name}`}</span></Link>;
  };
  const shownArrivals = view === "semua" ? arrivals : [];
  const shownOpen = view === "semua" || view === "menunggu" ? running : [];
  const shownClosed = view === "semua" || view === "selesai" ? closed : [];
  // Its time is over (or the later time the patient gave), and she is not here.
  const missed = (a: (typeof arrivals)[number]) => overdue({ state: a.state, startsAt: a.startsAt, expectedAt: p.late[a.id] }, now) && !p.same.joinable.some((x) => x.appointmentId === a.id && x.open);
  const nothingToday = visits.length === 0 && arrivals.length === 0;
  const label = (v: Visit) => `${v.patientName} ${time(v.startsAt ?? v.checkedInAt, tz)}`;
  const EMPTY: Record<View, string> = {
    semua: "Belum ada janji atau kunjungan hari ini.", menunggu: "Tidak ada kunjungan yang sedang berjalan.",
    "belum-bayar": "Tidak ada kunjungan yang belum dibayar.", selesai: "Belum ada kunjungan yang selesai hari ini.",
  };

  // Tagih: the patient's own bill, issued or still to make, never a list to search again (labels.ts billPage).
  const tagih = (v: Visit) => (pays ? billPage(v) : null);
  const ready = shownArrivals.filter((a) => now >= a.checkInFrom.getTime());
  const later = shownArrivals.filter((a) => now < a.checkInFrom.getTime());
  // `late`: her time is over, so the appointment is opened to call her or to mark that she did not come
  const pages = (patientId: string, appointmentId: string | null, late = false): HeaderLink[] => [
    { label: "Buka Data Pasien", href: `/pasien/${patientId}`, icon: <UserRound />, record: true },
    ...(appointmentId ? [{ label: late ? "Hubungi atau Tandai Tidak Datang" : "Buka Janji", href: `/jadwal/${appointmentId}`, icon: <CalendarDays />, record: true }] : []),
  ];
  // What to ask at the desk stands on the row before and after Pasien Datang, so the row keeps its height too.
  const wish = (patientId: string) => { const w = p.wishes?.[patientId]; return [w?.special && "Tamu khusus", ...wishParts(w, { calls: false })].filter(Boolean).join(" · "); };
  const asks = (patientId: string, name: string) => (p.facts && (p.facts.missing[patientId]?.length || patientId in p.facts.complaints) ? <ArrivalBadges patientId={patientId} name={name} complaint={p.facts.complaints[patientId]} missing={p.facts.missing[patientId]} openPack={p.openPack} /> : null);
  // Friends who come together and are not here yet, this one included.
  const friends = (id: string) => { const link = p.links[id]?.find((x) => x.kind === "friends")?.link; return link ? arrivals.filter((x) => p.links[x.id]?.some((y) => y.link === link)).length : 0; };
  const arrivalRow = (a: (typeof arrivals)[number]) => {
    const due = now >= a.checkInFrom.getTime();
    const ask = asks(a.patientId, a.patientName);
    // Her patient is here already (0368): the appointment joins that visit. After a visit that is closed she may also come a second time.
    const here = p.same.joinable.find((x) => x.appointmentId === a.id);
    const join = here && <JoinVisit ctx={p.ctx} visit={here.visitId} appointment={a.id} name={a.patientName} what={`${a.serviceName} ${time(a.startsAt, tz)}`} came={`${time(here.checkedInAt, tz)} ${zone}`} open={here.open} deposit={here.deposit} />;
    return (
      <WorkRow key={a.id} work={a.id} person name={a.patientName} lead={`${time(a.startsAt, tz)} ${zone}`} detail={[a.patientMrn, a.serviceName, wish(a.patientId), togetherText(p.links[a.id]), p.delays?.[a.id] && `dengan ${p.delays[a.id].name}, terlambat` /* how long: the line on top */, p.late[a.id] && `terlambat, ditunggu ${time(p.late[a.id], tz)}`].filter(Boolean).join(" · ")}
        badge={<>{debt(a.patientId, a.patientName, null)}{here?.open ? <StatusBadge tone="warning">Sudah di klinik</StatusBadge>
          : missed(a) ? <Link href={`/jadwal/${a.id}`} prefetch={false} className="inline-flex min-h-[var(--target)] items-center no-underline underline-offset-2 hover:underline focus-visible:underline"><StatusBadge tone="warning">Lewat jamnya</StatusBadge><span className="sr-only">{` ${a.patientName}, hubungi atau tandai tidak datang`}</span></Link>
          : <StatusBadge tone={a.state === "confirmed" ? "success" : "neutral"}>{a.state === "confirmed" ? "Dikonfirmasi" : "Terjadwal"}</StatusBadge>}{ask}</>}
        next={here?.open ? join : <CheckIn ctx={p.ctx} id={a.id} label={`${a.patientName} ${time(a.startsAt, tz)}`} ready={due} missing={p.facts?.missing[a.patientId]} friends={friends(a.id)} />}
        more={<RowMenu label={`Aksi lain untuk ${a.patientName} ${time(a.startsAt, tz)}`} links={pages(a.patientId, a.id, missed(a))} />}>
        {!due || here ? (
          <div className="grid min-w-0 gap-1">
            {here && !here.open && <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"><span>{`Tadi datang ${time(here.checkedInAt, tz)} ${zone}. Bila layanan ini sudah dikerjakan waktu itu, gabungkan.`}</span>{join}</div>}
            {!due && !here?.open && <p id={`${a.id}-from`} className="m-0 text-xs text-muted-foreground">{`Bisa dicatat datang mulai ${time(a.checkInFrom, tz)} ${zone}.`}</p>}
          </div>
        ) : null}
      </WorkRow>
    );
  };
  const rowId = (v: Visit) => v.appointmentId ?? v.id; // the row of an appointment stays the same row when its patient came
  const visitRow = (v: Visit): BoardRow => {
    // paid here, or a package session held for this visit, and not done yet: the treatment is still to come
    const held = !v.closedAt && (p.undone.includes(v.id) || p.facts?.visits[v.id]?.package === "reserved") && v.treatment !== "done";
    const track = trackStates(settled(v), held);
    const t = { ...track, blocker: boardBlocker(v, track.blocker, BLOCKER_COPY.pending_dispensing) };
    const cb = v.closedAt ? null : closeBlocker(v);
    const bill = v.closedAt ? null : tagih(v);
    const before = since(v);
    const fact = p.facts?.visits[v.id];
    const joined = p.same.joined.filter((x) => x.visitId === v.id);
    const others = v.closedAt ? [] : p.same.joinable.filter((x) => x.visitId === v.id);
    const why = [fact?.service ?? PURPOSE[fact?.purpose ?? ""], ...joined.map((x) => x.service)].filter(Boolean).join(" + ");
    const ticket = p.numbers[v.id];
    const main = v.closedAt ? null : mainStep({ bill: bill !== null, blocked: cb !== null, paid: v.payment === "done", list: ticket?.list, seen: beingSeen(v) || held || p.choosing.includes(v.id), sale: v.id in p.sales });
    const now = standing(v, t, held, main === "tutup", role === "fo_cashier" && v.doctor === "done" && v.selection === "not_started");
    const of = <span className="sr-only">{` ${label(v)}`}</span>;
    const next = main === "tagih" ? <Link href={bill!} className={step}>Tagih{of}</Link>
      : main === "jual" ? <Link href={p.sales[v.id]} className={step}>Jual Paket{of}</Link>
      : main === "panggil" ? <Link href={`${queue}#${ticket.list}`} className={step}>{ticket.list === "dipanggil" ? "Panggil Ulang" : "Panggil"}{of}</Link>
      : main === "tutup" ? <CloseVisit ctx={p.ctx} id={v.id} label={label(v)} untouched={untouched(v)} />
      : null;
    const more = v.closedAt ? <RowMenu label={`Aksi lain untuk ${label(v)}`} links={pages(v.patientId, v.appointmentId)} /> : (
      <VisitMenu ctx={p.ctx} id={v.id} label={label(v)} untouched={untouched(v)} undo={untouched(v) && before === null && joined.length === 0} close={main === "tutup" ? "step" : { blocker: cb ? BLOCKER_COPY[cb] : null }}
        links={[
          ...(bill && main !== "tagih" ? [{ label: "Tagih", href: bill, icon: <ReceiptText /> }] : []),
          ...(p.sales[v.id] && main !== "jual" ? [{ label: "Jual Paket", href: p.sales[v.id], icon: <Package /> }] : []),
          ...(ticket && main !== "panggil" ? [{ label: "Buka Antrean", href: `${queue}#${ticket.list}`, icon: <Megaphone /> }] : []),
          ...pages(v.patientId, v.appointmentId),
        ]} />
    );
    const missing = v.closedAt ? undefined : p.facts?.missing[v.patientId];
    const owes = v.closedAt ? null : debt(v.patientId, v.patientName, v.id);
    const row = (
      <WorkRow key={v.id} work={rowId(v)} person name={v.patientName} href={`/pasien/${v.patientId}`} detail={[v.patientMrn, why, !v.closedAt && v.doctorName && v.doctor !== "done" && v.doctor !== "not_needed" && `Dokter: ${splitName(v.doctorName, "Dokter")[0]}`, !v.closedAt && wish(v.patientId)].filter(Boolean).join(" · ")}
        // The queue number of the visit (DEC-058), under it when the patient came. The time of the appointment stands in the opened part.
        lead={(
          <span className="grid min-w-14 gap-0">
            {ticket && <span className="text-lg font-bold leading-6"><span className="sr-only">Nomor antrean </span>{ticket.number}</span>}
            <span className={cn("leading-4", ticket ? "text-xs font-normal text-muted-foreground" : "text-sm")}><span className="sr-only">Datang </span>{time(v.checkedInAt, tz)}</span>
          </span>
        )}
        // Beside the name only what the desk has to act on: a visit of an earlier day, another bill, and data to ask for.
        badge={before || owes || v.left || others.length > 0 || (missing?.length ?? 0) > 0 || (p.facts && v.patientId in p.facts.complaints) ? (
          <>
            {p.facts && v.patientId in p.facts.complaints && <StatusBadge tone="danger">Ada keluhan terbuka</StatusBadge>}
            {others.length > 0 && <StatusBadge tone="warning">{`${others.length} janji lain hari ini`}</StatusBadge>}
            {v.left && <StatusBadge tone="neutral">Pulang sebelum dilayani</StatusBadge>}
            {owes && debtMark(debts(v.patientId, v.id))}{/* the name is a link here, so the way to the bill stands in the opened part */}
            {before && <StatusBadge tone="warning">{`Belum ditutup sejak ${before}`}</StatusBadge>}
            {(missing?.length ?? 0) > 0 && !(owes || before || v.left || others.length > 0 || (p.facts && v.patientId in p.facts.complaints)) && <StatusBadge tone="neutral">Data belum lengkap</StatusBadge>}{/* alone only: it stands in the opened part too */}
          </>
        ) : undefined}
        // One main step (labels.ts). A visit without a number (left open since an earlier day) is not on today's Antrean, so there is
        // nobody to call there. What waits for somebody else (medicine, a treatment) is written under the bar.
        next={next} more={more}
        mid={<><VisitLine id={v.id} name={label(v)} at={now.at} states={t.states} note={now.note} tone={now.tone} />{!v.closedAt && <WaitLine short w={p.waits?.[v.id]} />}</>}
      >
        <VisitMore id={v.id}>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>{v.startsAt ? `Janji ${time(v.startsAt, tz)} ${zone}, datang ${time(v.checkedInAt, tz)} ${zone}` : `Datang tanpa janji, ${time(v.checkedInAt, tz)} ${zone}`}</span>
            {owes}
            {!v.closedAt && fact && <ArrivalBadges patientId={v.patientId} name={v.patientName} missing={missing} complaint={p.facts?.complaints[v.patientId]} pack={fact.package} openPack={p.openPack} />}
          </div>
          {joined.length > 0 && <p className="m-0 text-sm text-muted-foreground">{`Janji yang digabung: ${joined.map((x) => `${x.service} ${time(x.startsAt, tz)}`).join(", ")}.`}</p>}
          {others.length > 0 && (
            <div className="grid min-w-0 gap-1.5">
              <h3 className="m-0 text-sm font-medium">Janji lain hari ini</h3>
              <ul className="m-0 grid min-w-0 list-none gap-1.5 p-0">
                {others.map((x) => (
                  <li key={x.appointmentId} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{`${time(x.startsAt, tz)} ${zone} ${x.service}`}</span>
                    <JoinVisit ctx={p.ctx} visit={v.id} appointment={x.appointmentId} name={v.patientName} what={`${x.service} ${time(x.startsAt, tz)}`} came={`${time(v.checkedInAt, tz)} ${zone}`} open deposit={x.deposit} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {t.blocker ? <VisitTrack states={t.states} blocker={t.blocker} waits={t.waits} /> : <VisitTrack states={t.states} />}
        </VisitMore>
      </WorkRow>
    );
    // The same patient in the list Belum datang, right after Pasien Datang: the appointment's line, with the number and the next step.
    const came = v.startsAt && !v.closedAt && !before ? (
      <WorkRow key={v.id} work={rowId(v)} person name={v.patientName} lead={`${time(v.startsAt, tz)} ${zone}`} detail={[v.patientMrn, why, ticket && `nomor antrean ${ticket.number}`].filter(Boolean).join(" · ")}
        badge={<>{owes}<StatusBadge tone="success">Sudah datang</StatusBadge></>} next={next} more={more}>
        {asks(v.patientId, v.patientName)}
      </WorkRow>
    ) : undefined;
    // Somebody is with her and the desk has nothing to do: such a row stands closed under the open ones. Unknown waits hide nobody.
    const served = !v.closedAt && p.waits?.[v.id]?.waiting === false && main === null && !now.tone && !owes && others.length === 0;
    return { row, came, served };
  };
  const owedRow = (v: Visit) => (
    <WorkRow key={v.id} person name={v.patientName} detail={`${v.patientMrn} · datang ${time(v.checkedInAt, tz)} ${zone}`} badge={debt(v.patientId, v.patientName, v.id) ?? undefined}
      next={tagih(v)
        ? <Link href={tagih(v)!} className={step}>Buka Tagihan<span className="sr-only">{` ${v.patientName}`}</span></Link>
        : <p className="m-0 text-xs text-muted-foreground">Tagihan dibayar di Kasir.</p>} />
  );
  // Belum Bayar also holds who is here or still to come and owes another bill, once each.
  const owing = view !== "belum-bayar" ? [] : [...new Map([...running, ...arrivals].filter((x) => debts(x.patientId, null).length > 0 && !shownOwed.some((v) => v.patientId === x.patientId)).map((x) => [x.patientId, x])).values()];
  const owingRow = (x: (typeof owing)[number]) => {
    const b = debts(x.patientId, null);
    return <WorkRow key={x.patientId} person name={x.patientName} detail={`${x.patientMrn} · ${"checkedInAt" in x ? `datang ${time(x.checkedInAt, tz)}` : `janji ${time(x.startsAt, tz)}`} ${zone}`} badge={<StatusBadge tone="warning">{`Ada tagihan ${rupiah(sum(b))}`}</StatusBadge>}
      next={<Link href={debtPage(b)} prefetch={false} className={step}>Buka Tagihan<span className="sr-only">{` ${x.patientName}`}</span></Link>} />;
  };
  // Every row of the day, also the ones this view does not list: a row that is closed here keeps its place until the next filter.
  const rows: Record<string, BoardRow> = Object.fromEntries([
    ...shownOwed.map((v) => [`o:${v.id}`, { row: owedRow(v) }]),
    ...owing.map((x) => [`b:${x.patientId}`, { row: owingRow(x) }]),
    ...arrivals.map((a) => [a.id, { row: arrivalRow(a) }]),
    ...visits.map((v) => [rowId(v), visitRow(v)]),
  ]);
  const groups = {
    owed: [...shownOwed.map((v) => `o:${v.id}`), ...owing.map((x) => `b:${x.patientId}`)], ready: ready.map((a) => a.id), later: later.map((a) => a.id),
    open: shownOpen.map(rowId).filter((id) => !rows[id].served), served: shownOpen.map(rowId).filter((id) => rows[id].served), older: shownOlder.map(rowId), closed: shownClosed.map(rowId),
  };
  // What the search field of the board reads: name, No. RM, queue number.
  const words = (v: Visit) => `${v.patientName} ${v.patientMrn} ${p.numbers[v.id]?.number ?? ""}`;
  const find: Record<string, string> = Object.fromEntries([
    ...arrivals.map((a) => [a.id, `${a.patientName} ${a.patientMrn}`]), ...visits.flatMap((v) => [[rowId(v), words(v)], [`o:${v.id}`, words(v)]]),
    ...owing.map((x) => [`b:${x.patientId}`, `${x.patientName} ${x.patientMrn}`]),
  ]);
  const coming = arrivals.filter((a) => a.startsAt.getTime() >= now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];

  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Announcer>
      <Refresh />
      <PageTitle title="Hari Ini" subtitle={`${p.branch.name} · ${dayLabel(p.board.today)}`}
        action={{ label: "Pasien Datang tanpa janji", href: `${queue}${wide ? "&" : "?"}aksi=datang#datang`, icon: <UserPlus /> }}
        secondary={[
          ...(summary ? [{ label: "Ringkasan Shift", href: summary, icon: <ChartColumn /> }] : []),
          { label: "Janji Besok", href: `/jadwal/daftar?${new URLSearchParams({ cabang: p.branch.id, hari: "besok" })}`, icon: <Phone /> },
        ]}
        tabs={{ label: "Tampilan", items: (Object.keys(VIEWS) as View[]).map((v) => ({ label: VIEWS[v], href: href(v), active: view === v })) }} />
      <Announcement quiet />
      <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/hari-ini" />
      <Down rows={p.down} />
      <LateNow people={p.people ?? []} clinic={p.branch.name}><Link href={`${queue}#terlambat`} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline">Ubah</Link></LateNow>
      {/* arrives with the page: a line that came later pushed the list 70 px down (AU-people-settings-2); it never throws (ownRead) */}
      <ChecksToday />
      <AskedToday role={role} />
      {!p.facts && !nothingToday && <p role="status" className="m-0 text-xs text-muted-foreground">Tanda data belum lengkap dan paket pasien belum bisa dimuat. Muat ulang halaman.</p>}
      {nothingToday ? (
        <Empty art={<HariTenangScene />} message={EMPTY.semua} />
      ) : (
        <>
          <DayCard {...dayCount({ closed: closedToday.length, gone: closedToday.filter((v) => v.left).length, open: running.length, arrivals: arrivals.length, missed: arrivals.filter(missed).length })}
            next={coming ? `${time(coming.startsAt, tz)} ${coming.patientName}` : "Tidak ada janji berikutnya"}
            also={older.length === 0 ? null : <OlderLink away={shownOlder.length > 0 ? null : href("menunggu")}>{`${older.length} dari hari sebelumnya belum ditutup`}</OlderLink>} />
          {view === "belum-bayar" && p.bills && p.bills.length > 0 && (
            <p className="m-0 text-sm text-muted-foreground"><Link href={cabang("/kasir/terbuka")} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary tabular-nums underline-offset-2 hover:underline">{`Semua tagihan terbuka cabang ini: ${p.bills.length} tagihan, ${rupiah(sum(p.bills))}`}</Link></p>
          )}
          <OneVisitOpen><Board shown={`${p.branch.id}|${view}`} groups={groups} rows={rows} find={find} unfolded={view === "selesai"} empty={<Empty message={EMPTY[view]} action={{ label: "Hapus Filter", href: href("semua") }} />} /></OneVisitOpen>
        </>
      )}
      </Announcer>
    </main>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <Suspense fallback={<ListPage {...HEAD} tabsPlace state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
