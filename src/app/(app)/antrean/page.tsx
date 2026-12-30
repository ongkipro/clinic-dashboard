// Antrean (UX-6 ▸ Antrean, 19:54, PR-71, T-048): today's numbers of one branch, shown under the title
// (PR-84). Menunggu first (number large, Panggil with a room, Lewati behind "..."), then Dipanggil, Sedang dilayani (the intake, the examination or a
// treatment has started: nobody has to press Panggil for that, GAPS N02), Dilewati; below them
// "Pasien Datang tanpa janji", which opens a walk-in visit with the next number (Pendaftaran Pasien for a new
// patient), and Selesai, closed. Manager, Owner and Admin Pusat pair and revoke the branch's TV displays (numbers only).
import { cn } from "cn";
import { ClipboardPen, Package, UserPlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { HariTenangScene, PilihCabangScene } from "../../../components/art/scenes";
import { BranchSelect } from "../../../components/shell/branch-select";
import { FormSection } from "../../../components/templates/form-page";
import { splitName } from "../../../components/shell/sidebar";
import { WorkRow } from "../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { Announcement, Announcer } from "../../../components/ui/announcer";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import { waited } from "../../../modules/visits/waiting/estimate";
import { listOf, roomsFor, type Ticket } from "../../../modules/visits/queue/queue";
import { Empty } from "../jadwal/daftar/view";
import { ArrivalBadges, PACK } from "./badges";
import { LateForm } from "./late-form";
import { LateNow, WaitBadge, waitText } from "./waiting";
import { Board } from "./board";
import { calledText } from "./call-again-text";
import { DISPLAY, loadAntrean, REGISTRARS } from "./data";
import { PairDisplay, RevokeDisplay, TicketActions, WalkIn } from "./forms";
import { dayLabel, PURPOSE, time, ZONE } from "./labels";
import { AskBranch } from "../pembelian/frame";

export const metadata: Metadata = { title: "Antrean" };
type Q = { cabang?: string; aksi?: string };
const way = "inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline focus-visible:underline";
const muted = "m-0 text-xs text-muted-foreground";
const HEAD = { title: "Antrean", subtitle: "Panggil pasien ke ruangnya dan catat yang datang tanpa janji." };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadAntrean(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} state={{ kind: "permission", object: "antrean", page: "/antrean", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka antreannya.", action: "Pilih Cabang", actionHref: "/saya/cabang", art: <PilihCabangScene /> }} />;
  if (p.kind === "choose") return <ListPage {...HEAD} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/antrean" keep={q} ask="Cabang mana yang ingin dilihat?" about="Antrean berjalan per cabang." /></ListPage>;
  const tz = p.board.timezone;
  const zone = ZONE[tz] ?? "";
  const named = p.pickBranch ? p.branch.id : null;
  const fact = (t: Ticket) => p.facts?.visits[t.visitId];
  const list = (t: Ticket) => listOf(t, fact(t)?.servedAt);
  const opened = q.aksi === "datang";
  const by = (s: ReturnType<typeof listOf>) => p.board.tickets.filter((t) => list(t) === s);
  const why = (t: Ticket) => fact(t)?.service ?? PURPOSE[fact(t)?.purpose ?? ""];
  // Whose care has begun is not in the room she was called to any more: the row says since when instead.
  const said = (t: Ticket) => {
    const since = list(t) === "dilayani" ? fact(t)?.servedAt : null;
    return since ? [`dilayani sejak ${time(since, tz)}\u00a0${zone}`] : t.roomName ? [calledText({ room: t.roomName, by: t.calledBy ?? null, at: t.calledAt && time(t.calledAt, tz) })] : [];
  };
  // Whose patient she is: only where there is somebody to choose between (0673).
  const doctors = p.board.doctors ?? [];
  const whose = (t: Ticket) => (doctors.length < 2 ? [] : t.doctorName ? [`Dokter: ${splitName(t.doctorName, "Dokter")[0]}`] : t.needsDoctor ? ["Belum ada dokter"] : []);
  const row = (t: Ticket) => {
    const w = p.waits?.[t.visitId], wait = waitText(w), with_ = wait.join(" ");
    // One badge beside the name, the most urgent: an open complaint, then the wait, then missing data, then a package. The others are words of the
    // line under the name, and their pages stand behind "...".
    const complaint = p.facts?.complaints[t.patientId], missing = p.facts?.missing[t.patientId] ?? [], pack = fact(t)?.package ?? null;
    const top = !fact(t) ? "tunggu" : complaint !== undefined ? "keluhan" : w?.waiting ? "tunggu" : missing.length > 0 ? "data" : "paket";
    const others = !fact(t) ? [] : [top === "keluhan" && w?.waiting && `sudah menunggu ${waited(w.minutes)}`, top !== "data" && missing.length > 0 && "data belum lengkap", top !== "paket" && pack && PACK[pack].toLowerCase()].filter((x) => typeof x === "string");
    return (
    // the state is the heading above the list; what the wait says already (how she came, since when she is served) is not said twice
    <WorkRow key={t.id} work={t.id} ownStep person name={t.patientName} lead={<span className="text-xl font-bold leading-7">{t.number}</span>}
      detail={[t.patientMrn, ...(/janji/.test(with_) ? [] : [t.kind === "walk_in" ? "tanpa janji" : "dengan janji"]), ...(why(t) ? [why(t)] : []), ...whose(t), ...(/ sejak /.test(with_) ? [] : said(t)), ...wait, ...others].join(" · ")}
      more={<TicketActions links={[
        ...(missing.length > 0 ? [{ label: "Lengkapi Data", href: `/pasien/${t.patientId}?bagian=data-diri`, icon: <ClipboardPen />, record: true }] : []),
        ...(pack && p.openPack ? [{ label: "Paket & Saldo", href: `/kasir/paket-saldo/${t.patientId}`, icon: <Package />, record: true }] : []),
      ]} ctx={p.ctx} ticket={t.id} visit={t.visitId} patient={t.patientId} label={`${t.number} ${t.patientName}`} rooms={roomsFor(p.board.rooms, t).map((r) => (r.id === t.bookedRoom?.id ? { ...r, booked: true } : r))} room={t.roomId} branch={named} seen={{ at: t.calledText ?? null, room: t.roomId }}
        doctor={doctors.length > 1 && t.needsDoctor ? { now: t.doctorId && t.doctorName ? { id: t.doctorId, name: t.doctorName } : null, doctors } : undefined}
        state={list(t) === "dilayani" ? "serving" : t.state}
        ask={t.kind === "walk_in" && fact(t) && !fact(t)!.service && ["menunggu", "dipanggil", "dilewati"].includes(list(t)) ? { visit: t.visitId, purpose: fact(t)!.purpose } : undefined} />}
      badge={top === "tunggu" ? w?.waiting && <WaitBadge w={w} /> : <ArrivalBadges patientId={t.patientId} name={t.patientName} complaint={top === "keluhan" ? complaint : undefined} missing={top === "data" ? missing : []} pack={top === "paket" ? pack : null} openPack={p.openPack} />} />
    );
  };
  const groups = {
    menunggu: by("menunggu").map((t) => t.id), dipanggil: by("dipanggil").map((t) => t.id), dilayani: by("dilayani").map((t) => t.id),
    dilewati: by("dilewati").map((t) => t.id), selesai: by("selesai").map((t) => t.id),
  };
  const walkIn = (
      <FormSection id="datang" title="Pasien Datang tanpa janji" stacked
        description={REGISTRARS.includes(p.role)
          ? "Cari pasiennya, atau isi empat data untuk pasien baru. Pasien dengan janji dicatat datang di Hari Ini."
          : "Pasien baru didaftarkan oleh front office atau CS pusat. Pasien dengan janji dicatat datang di Hari Ini."}>
        {/* the key: the header's link mounts the search again, with the cursor in it */}
        <WalkIn key={opened ? "datang" : ""} ctx={p.ctx} branch={named} focus={opened} services={p.services ?? []} place={p.branch.id} tz={tz} register={REGISTRARS.includes(p.role) ? p.branch.id : null} />
        {/* the two other ways in, quieter than the search above them */}
        <div className="flex min-w-0 flex-wrap gap-x-5 text-sm">
          {REGISTRARS.includes(p.role) && <Link className={way} href="/pasien/baru">Pendaftaran Pasien</Link>}
          <Link className={way} href={named ? `/hari-ini?cabang=${named}` : "/hari-ini"}>Hari Ini</Link>
        </div>
      </FormSection>
  );
  const late = (
      <FormSection id="terlambat" title="Petugas terlambat" description="Catat sekali. Perkiraan tunggu pasien yang menunggu orang ini ikut mundur, dan ada pesan untuk disalin." stacked>
        <LateForm ctx={p.ctx} branch={p.branch.id} people={p.people ?? []} />
      </FormSection>
  );
  const displays = DISPLAY.includes(p.role) && (
        <FormSection id="layar" title="Layar TV" description="Layar menampilkan nomor dan ruang saja, tanpa nama pasien." stacked>
          {p.board.displays.length > 0 && (
            <ul className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0">
              {p.board.displays.map((d) => (
                <li key={d.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span className="grid min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{d.label}<span className={cn(muted, "font-normal")}>{`dipasangkan ${time(d.createdAt, tz)} ${zone}`}</span></span>
                  <RevokeDisplay ctx={p.ctx} display={d.id} label={d.label} />
                </li>
              ))}
            </ul>
          )}
          <PairDisplay ctx={p.ctx} branch={named} />
        </FormSection>
  );
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Announcer>
        <WorklistRefresh />
        <PageTitle title="Antrean" subtitle={`${p.branch.name} · ${dayLabel(p.board.today)}`}
          action={{ label: "Pasien Datang tanpa janji", href: `/antrean?${named ? `cabang=${named}&` : ""}aksi=datang#datang`, icon: <UserPlus /> }} />
        <Announcement quiet />
        <div className="min-w-0 empty:hidden"><BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/antrean" /></div>
        <LateNow people={p.people ?? []} clinic={p.branch.name} />
        {!p.facts && p.board.tickets.length > 0 && <p role="status" className={muted}>Tanda data belum lengkap, paket, dan status pelayanan belum bisa dimuat. Muat ulang halaman.</p>}
        <Board key={p.branch.id} groups={groups} rows={Object.fromEntries(p.board.tickets.map((t) => [t.id, row(t)]))} first={opened ? walkIn : undefined} forms={opened ? <>{late}{displays}</> : <>{walkIn}{late}{displays}</>}
          finished={by("selesai").map((t) => <WorkRow key={t.id} person name={t.patientName} lead={t.number} detail={t.patientMrn} />)}
          empty={<Empty art={<HariTenangScene />} message={groups.selesai.length === 0 ? "Belum ada nomor antrean hari ini." : "Tidak ada yang menunggu. Semua nomor hari ini sudah selesai."} />} />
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
