// Antrean (UX-6 ▸ Antrean, 19:54, PR-71, T-048): today's numbers of one branch, shown under the title
// (PR-84). Menunggu first (number large, Panggil with a room, Lewati behind "..."), then Dipanggil, Sedang dilayani (the intake, the examination or a
// treatment has started: nobody has to press Panggil for that, GAPS N02), Dilewati; below them
// "Pasien Datang tanpa janji", which opens a walk-in visit with the next number (Pendaftaran Pasien for a new
// patient), and Selesai, closed. Manager, Owner and Admin Pusat pair and revoke the branch's TV displays (numbers only).
import { cn } from "cn";
import { UserPlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { HariTenangScene, PilihCabangScene } from "../../../components/art/scenes";
import { BranchSelect } from "../../../components/shell/branch-select";
import { FormSection } from "../../../components/templates/form-page";
import { WorkRow } from "../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { Announcement, Announcer } from "../../../components/ui/announcer";
import { listOf, type Ticket } from "../../../modules/visits/queue/queue";
import { Empty } from "../jadwal/daftar/view";
import { ArrivalBadges } from "./badges";
import { Board } from "./board";
import { DISPLAY, loadAntrean, REGISTRARS } from "./data";
import { PairDisplay, RevokeDisplay, TicketActions, WalkIn } from "./forms";
import { dayLabel, PURPOSE, time, ZONE } from "./labels";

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
    return since ? [`dilayani sejak ${time(since, tz)}\u00a0${zone}`] : t.roomName ? [t.roomName, ...(t.calledAt ? [`${time(t.calledAt, tz)}\u00a0${zone}`] : [])] : [];
  };
  const row = (t: Ticket) => (
    // the state is the heading above the list
    <WorkRow key={t.id} work={t.id} person name={t.patientName} lead={<span className="text-xl font-bold leading-7">{t.number}</span>}
      detail={[t.patientMrn, t.kind === "walk_in" ? "tanpa janji" : "dengan janji", ...(why(t) ? [why(t)] : []), ...said(t)].join(" · ")}
      more={<TicketActions ctx={p.ctx} ticket={t.id} patient={t.patientId} label={`${t.number} ${t.patientName}`} rooms={p.board.rooms} room={t.roomId} state={list(t) === "dilayani" ? "serving" : t.state} />}
      badge={fact(t) && <ArrivalBadges patientId={t.patientId} name={t.patientName} missing={p.facts?.missing[t.patientId]} pack={fact(t)!.package} openPack={p.openPack} />} />
  );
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
        <WalkIn key={opened ? "datang" : ""} ctx={p.ctx} branch={named} focus={opened} register={REGISTRARS.includes(p.role) ? p.branch.id : null} />
        {/* the two other ways in, quieter than the search above them */}
        <div className="flex min-w-0 flex-wrap gap-x-5 text-sm">
          {REGISTRARS.includes(p.role) && <Link className={way} href="/pasien/baru">Pendaftaran Pasien</Link>}
          <Link className={way} href={named ? `/hari-ini?cabang=${named}` : "/hari-ini"}>Hari Ini</Link>
        </div>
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
        <PageTitle title="Antrean" subtitle={`${p.branch.name} · ${dayLabel(p.board.today)}`}
          action={{ label: "Pasien Datang tanpa janji", href: `/antrean?${named ? `cabang=${named}&` : ""}aksi=datang#datang`, icon: <UserPlus /> }} />
        <Announcement quiet />
        <div className="min-w-0 empty:hidden"><BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/antrean" /></div>
        {!p.facts && p.board.tickets.length > 0 && <p role="status" className={muted}>Tanda data belum lengkap, paket, dan status pelayanan belum bisa dimuat. Muat ulang halaman.</p>}
        <Board key={p.branch.id} groups={groups} rows={Object.fromEntries(p.board.tickets.map((t) => [t.id, row(t)]))} first={opened ? walkIn : undefined} forms={opened ? displays || null : <>{walkIn}{displays}</>}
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
