// Kehadiran Saya (PF-1, PR-48, 0480): Datang and Pulang of the signed-in person on the clock of the server, and the own month with every correction and who made it.
// ?kode= comes from the QR on the screen of the branch; opening it records nothing, the button does. Nobody sees somebody else's hours here.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { JadwalKosongScene } from "../../../../components/art/scenes";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { DashboardCell, DashboardGrid } from "../../../../components/dashboard/page";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { WorkRow } from "../../../../components/templates/rows";
import { KpiRow, ListPage, PageTitle, RowList, StateView } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { type MyAttendance, myAttendance } from "../../../../modules/attendance/attendance";
import { type AttendanceRow, perPerson, totals } from "../../../../modules/attendance/days";
import { listBranches } from "../../../../modules/org/branches/branches";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { DateSteps } from "../../jadwal/daftar/view";
import { dayLabel, time, ZONE } from "../../jadwal/labels";
import { addDays, addMonths, clock, entryText, FORGOT, hours, long, MONTH, monthDays, monthName, STATUS, statusText, WRITERS } from "../../staf/kehadiran/labels";
import { MarkForm, ServerClock } from "./forms";

export const metadata: Metadata = { title: "Kehadiran Saya" };
const HEAD = { title: "Kehadiran Saya", subtitle: "Catat Datang dan Pulang, lalu lihat kehadiran Anda bulan ini." };
type Q = { bulan?: string; kode?: string };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const roleName = (r: string) => ROLE_LABEL[r as Role] ?? r;

function Today({ mine, tz, ctx, code, now }: { mine: MyAttendance; tz: string; ctx: ReturnType<typeof renderedContext>; code: string; now: number }) {
  const { last } = mine;
  const at = last?.timezone ?? tz;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(mine.now);
  const shifts = mine.rows.filter((r) => r.starts && r.date === today);
  const open = last && !last.left;
  const line = !last ? "Anda belum tercatat datang."
    : open ? `Datang tercatat pukul ${time(last.came, at)} di ${last.branch}.` : `Datang pukul ${time(last.came, at)}, pulang pukul ${time(last.left!, at)} di ${last.branch}.`;
  return (
    <SectionCard id="catat" title={dayLabel(today)} description={shifts.length > 0 ? `Jadwal ${shifts.map((r) => `${hours(r)} ${ZONE[r.timezone] ?? ""} di ${r.branch}`).join(", ")}` : "Tidak ada jadwal kerja hari ini."}>
      <div className="grid min-w-0 gap-1">
        <p className="m-0 text-3xl font-bold tracking-tight text-foreground"><ServerClock now={now} tz={tz} zone={ZONE[tz] ?? ""} /></p>
        <p role="status" className="m-0 text-sm font-medium text-foreground">{line}</p>
      </div>
      {/* after a Pulang: back again after a break, or the Pulang was pressed too early */}
      <MarkForm ctx={ctx} main={open ? "out" : "in"} also={last && !open ? "out" : undefined} alsoLabel="Ubah Pulang ke Sekarang" code={code} />
    </SectionCard>
  );
}

const Day = ({ r }: { r: AttendanceRow }) => {
  const lines = r.corrected || r.stays.length > 1 ? r.stays.flatMap((s) => s.entries.filter((e) => r.corrected || e === s.entries.at(-1)).map((e) => entryText(e, r.timezone, roleName))) : [];
  return (
    <WorkRow name={dayLabel(r.date)}
      badge={<span className="inline-flex flex-wrap gap-1"><StatusBadge tone={STATUS[r.status].tone}>{statusText(r)}</StatusBadge>{r.forgot && <StatusBadge tone="warning">{FORGOT}</StatusBadge>}</span>}
      detail={[r.branch, hours(r) && `jadwal ${hours(r)}`, r.came && `datang ${clock(r.came, r.timezone)}`, r.left && `pulang ${clock(r.left, r.timezone)}`].filter(Boolean).join(" · ")}>
      {lines.length > 0 && <ul className="m-0 grid list-none gap-0.5 p-0">{lines.map((x, i) => <li key={i} className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{x}</li>)}</ul>}
    </WorkRow>
  );
};

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return <ListPage {...HEAD} as="section" state={{ kind: "permission", object: "kehadiran", page: "/saya/kehadiran" }} />;
  const c = rc.active.context;
  const d = await withTenantContext(await appPool(), c, async (db) => {
    const branches = await listBranches(db);
    const tz = branches.find((b) => b.id === c.activeBranchId)?.timezone ?? branches[0]?.timezone ?? "Asia/Jakarta";
    const today = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d`, [tz])).rows[0].d as string;
    const month = q.bulan && MONTH.test(q.bulan) && q.bulan <= today.slice(0, 7) ? q.bulan : today.slice(0, 7);
    const { from, to } = monthDays(month, today);
    // today's shift, and one that began yesterday evening, whatever month is open
    return { tz, today, month, now: await myAttendance(db, addDays(today, -1), today), rows: (await myAttendance(db, from, to)).rows };
  });
  const own = d.now.last ? d.now.last.timezone : d.tz;
  const sum = totals(perPerson(d.rows));
  const now = d.today.slice(0, 7);
  const href = (bulan: string) => (bulan === now ? "/saya/kehadiran" : `/saya/kehadiran?bulan=${bulan}`);
  const list = [...d.rows].reverse();
  const writer = WRITERS.has(c.actingRole);
  return (
    <>
      <PageTitle {...HEAD} />
      <DashboardGrid>
        <DashboardCell span={{ t3: 5 }} start>
          {d.now.screens === 0
            ? <StateView state={{ kind: "empty", message: writer ? "Kehadiran belum dipakai di cabang Anda. Pasangkan satu layar kode dulu." : "Kehadiran belum dipakai di cabang Anda. Manajer cabang memasangkan layarnya di Kehadiran.", ...(writer ? { action: "Pasangkan Layar", actionHref: "/staf/kehadiran#layar" } : {}) }} />
            : <Today mine={d.now} tz={own} ctx={renderedContext(c)} code={/^\d{6}$/.test(q.kode ?? "") ? q.kode! : ""} now={d.now.now.getTime()} />}
        </DashboardCell>
        <DashboardCell span={{ t3: 7 }} start>
          <section aria-labelledby="bulan" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h2 id="bulan" className="m-0 text-base font-semibold text-foreground">Bulan ini dan sebelumnya</h2>
              <DateSteps prev={href(addMonths(d.month, -1))} next={d.month === now ? undefined : href(addMonths(d.month, 1))} pick={{ by: "month", at: d.month, max: now, href: href("TANGGAL") }}>{monthName(d.month)}</DateSteps>
            </div>
            {list.length === 0 ? <StateView state={{ kind: "empty", message: `Belum ada kehadiran pada ${monthName(d.month)}.`, art: <JadwalKosongScene /> }} /> : (
              <>
                <KpiRow items={[
                  { label: "Hadir", value: String(sum.attended), basis: `Dari ${sum.shifts} jadwal kerja` },
                  { label: "Terlambat", value: String(sum.late), basis: sum.late > 0 ? long(sum.lateMinutes) : "Tidak ada" },
                  { label: "Jam hadir", value: long(sum.minutes), basis: [sum.here > 0 && "Hari ini belum terhitung", sum.forgot > 0 && `${sum.forgot} hari tanpa jam pulang`].filter(Boolean).join(" · ") || "Dari Datang sampai Pulang" },
                ]} />
                <RowList label={`Kehadiran ${monthName(d.month)}`}>{list.map((r, i) => <Day key={`${r.date}-${i}`} r={r} />)}</RowList>
                <p className={muted}>Ada jam yang salah? Minta manajer cabang mengoreksinya. Setiap koreksi tercatat dengan alasannya.</p>
              </>
            )}
          </section>
        </DashboardCell>
      </DashboardGrid>
    </>
  );
}

export default function KehadiranSayaPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} label="Memuat kehadiran" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
