// Jadwal Saya (Saya › Jadwal Saya, 19:229; HYG-NAV-1): the caller's own shifts and leave for the next 14 days and, for performers, their
// own appointments at all their branches, each opening the appointment (readable at every own branch, so no change of branch first); schedules are set in Jadwal Praktik (UX-33). On request the days after them, to the end of next month, without appointments (JDW-14). Under them Ajukan Cuti atau Izin with the requests that still wait (0384).
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { JadwalKosongScene } from "../../../../components/art/scenes";
import { ListPage, RowList } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { buttonVariants } from "../../../../components/ui/button";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { FormSection } from "../../../../components/templates/form-page";
import { WorkRow } from "../../../../components/templates/rows";
import { time, ZONE } from "../../jadwal/labels";
import { aboutOf, titleOf, when } from "../permintaan/labels";
import { type JadwalSaya, loadJadwalSaya } from "./data";
import { LeaveRequestForm, WithdrawLeave } from "./forms";
import { LEAVE, type Shift } from "./model";

export const metadata: Metadata = { title: "Jadwal Saya" };
const TITLE = "Jadwal Saya";
const sub = (tz: string) => `Jam praktik, cuti dan janji Anda 14 hari ke depan (${ZONE[tz] ?? tz}).`;
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
// House time format "08.00" for the DB "08:00" shift strings, same as the appointment times. A shift is written in its own branch's time; the zone is
// named when it is not the one of the page.
const hm = (t: string) => t.slice(0, 5).replace(":", ".");
const shiftText = (s: Shift, tz: string) => `${hm(s.starts)}–${hm(s.ends)}${s.timezone === tz ? "" : ` ${ZONE[s.timezone] ?? s.timezone}`} · ${s.branch}`;
const label = "m-0 text-xs font-medium text-muted-foreground";

function Ajukan({ r }: { r: Extract<JadwalSaya, { kind: "ok" }> }) {
  if (r.workAt.length === 0) return null;
  return (
    <Announcer><FormSection id="ajukan" stacked title="Ajukan cuti atau izin" description="Dijawab manajer cabang. Jawabannya muncul di Notifikasi dan Permintaan Saya."
      action={<Link href="/saya/permintaan" className="inline-flex min-h-[var(--target)] items-center text-sm font-medium text-primary no-underline hover:underline">Lihat jawaban sebelumnya</Link>}>
      <Announcement />
      {r.asked.length > 0 && (
        <RowList label="Pengajuan yang menunggu jawaban">
          {r.asked.map((q) => (
            <WorkRow key={q.id} name={`${titleOf(q)} · ${aboutOf(q)}`} badge={<StatusBadge tone="warning">Menunggu</StatusBadge>} detail={[q.branchName, q.reason, `diajukan ${when(q.requestedAt)}`].filter(Boolean).join(" · ")}
              more={<WithdrawLeave ctx={r.ctx} id={q.id} label={`${titleOf(q)} ${aboutOf(q)} ${q.branchName ?? ""}`} />} />
          ))}
        </RowList>
      )}
      <LeaveRequestForm ctx={r.ctx} branches={r.workAt} active={r.activeBranchId} today={r.from} />
    </FormSection></Announcer>
  );
}

// The days after the 14 (JDW-14): one line a day, until the last day that is filled; a day without hours before it is a day off. Shifts and leave only.
function Later({ r }: { r: Extract<JadwalSaya, { kind: "ok" }> }) {
  if (!r.later) return <Link href="/saya/jadwal?sampai=bulan-depan" scroll={false} className={cn(buttonVariants({ variant: "outline" }), "h-auto min-h-[var(--target)] justify-self-start py-2 whitespace-normal no-underline")}>Lihat Sampai Akhir Bulan Depan</Link>;
  const { days, last } = r.later;
  const shown = days.filter((d) => d.leave || (last !== null && d.date <= last));
  return (
    <FormSection id="bulan-depan" stacked title="Setelah 14 hari ini" description={last ? `Jadwal Anda terisi sampai ${dayLabel(last)}.` : "Belum ada jam kerja yang diisi."}>
      {shown.length > 0 && (
        <ol aria-label="Jadwal sampai akhir bulan depan" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {shown.map((d) => (
            <li key={d.date} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
              <span className={d.shifts.length > 0 ? "font-medium" : "text-muted-foreground"}>{dayLabel(d.date)}</span>
              <span className="grid min-w-0 justify-items-end gap-1 tabular-nums">
                {d.leave && <StatusBadge tone="warning">{`${LEAVE[d.leave.kind] ?? d.leave.kind} · ${d.leave.branch}`}</StatusBadge>}
                {d.shifts.map((s) => <span key={`${s.branch}${s.starts}`}>{shiftText(s, r.tz)}</span>)}
                {d.shifts.length === 0 && !d.leave && <span className="text-muted-foreground">Tidak bertugas</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </FormSection>
  );
}

async function Body({ searchParams }: { searchParams?: Promise<{ sampai?: string }> } = {}) {
  const r = await loadJadwalSaya((await searchParams)?.sampai === "bulan-depan");
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "jadwal", page: "/saya/jadwal" }} />;
  // The form asks a branch; somebody who works at none (an Owner, Admin Pusat) has no form to jump to.
  const ask = r.workAt.length > 0 ? { label: "Ajukan Cuti atau Izin", href: "#ajukan" } : undefined;
  const busy = r.days.filter((d) => d.shifts.length || d.leave || d.out.length || d.appointments.length);
  if (busy.length === 0) {
    return (
      <><ListPage as="section" title={TITLE} subtitle={sub(r.tz)} primaryAction={ask} state={{ kind: "empty", art: <JadwalKosongScene />, ...(!r.plans || ask ? { message: "Belum ada jadwal untuk 14 hari ke depan. Hubungi manajer cabang jika seharusnya ada." }
        : { message: "Anda tidak bertugas di cabang tertentu, jadi tidak ada jam kerja di sini. Jadwal semua staf ada di Jadwal Praktik.", action: "Buka Jadwal Praktik", actionHref: "/jadwal-staf" }) }} />{(!r.plans || ask) && <Later r={r} />}<Ajukan r={r} /></>
    );
  }
  // one branch for everything: its name is said by the hours, not again on every appointment
  const places = new Set(r.days.flatMap((d) => [...d.shifts, ...d.appointments].map((x) => x.branch)));
  return (
    <><ListPage as="section" title={TITLE} subtitle={sub(r.tz)} primaryAction={ask} state={{ kind: "rows" }}>
      <ol aria-label="Jadwal per hari" className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-4 p-0">
        {busy.map((d) => (
          <li key={d.date} className="grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-base font-semibold text-foreground">{dayLabel(d.date)}</h2>
              {d.leave && <StatusBadge tone="warning">{`${LEAVE[d.leave.kind] ?? d.leave.kind} · ${d.leave.branch}`}</StatusBadge>}
            </div>
            {d.out.map((t) => <p key={t} className="m-0 text-sm font-medium text-warning [overflow-wrap:anywhere]">{t}</p>)}
            {d.shifts.length > 0 && (
              <div className="grid gap-1">
                <p className={label}>Jam praktik</p>
                {d.shifts.map((s) => <p key={`${s.branch}${s.starts}`} className="m-0 text-sm tabular-nums">{shiftText(s, r.tz)}</p>)}
              </div>
            )}
            {r.appointmentsShown && (
              <div className="grid gap-1 border-t border-border pt-3">
                <p className={label}>Janji</p>
                {d.appointments.length > 0 ? (
                  <ul aria-label={`Janji ${dayLabel(d.date)}`} className="m-0 grid list-none gap-1 p-0">
                    {d.appointments.map((a) => (
                      <li key={a.id} className="min-w-0">
                        <Link href={`/jadwal/${a.id}`} prefetch={false} className="-mx-2 grid min-h-[var(--target)] min-w-0 content-center rounded-md px-2 py-1 text-sm text-foreground no-underline hover:bg-accent [overflow-wrap:anywhere]">
                          <span><span className="font-medium tabular-nums">{`${time(a.startsAt, a.timezone)}–${time(a.endsAt, a.timezone)}${a.timezone === r.tz ? "" : ` ${ZONE[a.timezone] ?? a.timezone}`}`}</span>{` · ${a.patient}`}</span>
                          <span className="text-xs text-muted-foreground">{[a.service, places.size > 1 && a.branch].filter(Boolean).join(" · ")}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={muted}>Belum ada janji.</p>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
    </ListPage><Later r={r} /><Ajukan r={r} /></>
  );
}

export default function JadwalSayaPage({ searchParams }: { searchParams?: Promise<{ sampai?: string }> } = {}) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat jadwal" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
