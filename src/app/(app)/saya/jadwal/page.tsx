// Jadwal Saya (Saya › Jadwal Saya, 19:229; HYG-NAV-1): the caller's own shifts and leave for the next 14 days and, for performers, their
// own appointments at all their branches, by week with the days off between them, each opening the appointment (readable at every own branch, so no change of branch first); schedules are set in Jadwal Praktik (UX-33). On request the days after them, to the end of next month, without appointments (JDW-14). Under them Ajukan Cuti atau Izin with the requests that still wait (0384).
import { cn } from "cn";
import { CalendarDays, CalendarOff } from "lucide-react";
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
import { weekLabel } from "../../jadwal-staf/labels";
import { aboutOf, titleOf, when } from "../permintaan/labels";
import { type JadwalSaya, loadJadwalSaya } from "./data";
import { LeaveRequestForm, WithdrawLeave } from "./forms";
import { LEAVE, mondayOf, type MyDay, type Shift, weeksOf } from "./model";

export const metadata: Metadata = { title: "Jadwal Saya" };
const TITLE = "Jadwal Saya";
const sub = (tz: string, at?: string) => `Jam kerja, cuti, dan janji Anda 14 hari ke depan${at ? ` di ${at}` : ""} (${ZONE[tz] ?? tz}).`;
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
// House time format "08.00" for the DB "08:00" shift strings, same as the appointment times. A shift is written in its own branch's time; the zone is
// named when it is not the one of the page, and the branch when there is more than one: the only one is said once, under the title.
const hm = (t: string) => t.slice(0, 5).replace(":", ".");
const shiftText = (s: Shift, tz: string, several: boolean) => `${hm(s.starts)}–${hm(s.ends)}${s.timezone === tz ? "" : ` ${ZONE[s.timezone] ?? s.timezone}`}${several ? ` · ${s.branch}` : ""}`;
// A day without anything in it: a day off only where the manager has planned this person's week.
const offText = (d: MyDay) => (d.planned ? "Libur" : "Belum dijadwalkan");
/** The branches of this page: where the person works and every one in the days shown. The only one is named under the title; of several, each row names its own. */
function where(r: Extract<JadwalSaya, { kind: "ok" }>): { several: boolean; only?: string } {
  const all = new Set([...r.workAt.map((b) => b.name), ...[...r.days, ...(r.later?.days ?? [])].flatMap((d) => [...d.shifts, ...d.leave, ...d.out, ...d.appointments].map((x) => x.branch))]);
  return all.size > 1 ? { several: true } : { several: false, only: [...all][0] };
}
const leaveText = (l: { kind: string; branch: string }, several: boolean) => `${LEAVE[l.kind] ?? l.kind}${several ? ` · ${l.branch}` : ""}`;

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

// The days after the 14 (JDW-14): one line a day, by week, until the last day that is filled. Shifts and leave only.
function Later({ r }: { r: Extract<JadwalSaya, { kind: "ok" }> }) {
  if (!r.later) return <Link href="/saya/jadwal?sampai=bulan-depan" scroll={false} className={cn(buttonVariants({ variant: "outline" }), "h-auto min-h-[var(--target)] justify-self-start py-2 whitespace-normal no-underline")}>Lihat Sampai Akhir Bulan Depan</Link>;
  const { days, last } = r.later;
  const { several } = where(r);
  const weeks = weeksOf(days.filter((d) => d.leave.length > 0 || (last !== null && d.date <= last)));
  return (
    <FormSection id="bulan-depan" stacked title="Setelah 14 hari ini" description={last ? `Jadwal Anda terisi sampai ${dayLabel(last)}.` : "Belum ada jam kerja yang diisi."}>
      {weeks.length > 0 && (
        <div className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-x-8 gap-y-5">
          {weeks.map((w) => { const week = weekLabel(mondayOf(w[0].date)); return (
            <section key={w[0].date} aria-label={`Minggu ${week}`} className="grid min-w-0 content-start">
              <h3 className="m-0 pb-1 text-xs font-semibold text-muted-foreground tabular-nums">{week}</h3>
              <ol aria-label={`Jadwal ${week}`} className="m-0 grid min-w-0 list-none divide-y divide-border border-t border-border p-0">
                {w.map((d) => (
                  // one branch: the hours stand at the right of the day; several: under it, because their names need the room
                  <li key={d.date} className={cn("min-w-0 gap-x-4 gap-y-1 py-2 text-sm", several ? "grid" : "flex flex-wrap justify-between")}>
                    <span className={d.shifts.length > 0 ? "font-medium" : "text-muted-foreground"}>{dayLabel(d.date)}</span>
                    <span className={cn("grid min-w-0 gap-1 tabular-nums", !several && "ml-auto justify-items-end text-right")}>
                      {d.leave.map((l) => <StatusBadge key={l.branch} tone="warning">{leaveText(l, several)}</StatusBadge>)}
                      {d.shifts.map((s) => <span key={`${s.branch}${s.starts}`}>{shiftText(s, r.tz, several)}</span>)}
                      {d.shifts.length === 0 && d.leave.length === 0 && <span className="text-muted-foreground">{offText(d)}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ); })}
        </div>
      )}
    </FormSection>
  );
}

async function Body({ searchParams }: { searchParams?: Promise<{ sampai?: string }> } = {}) {
  const r = await loadJadwalSaya((await searchParams)?.sampai === "bulan-depan");
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "jadwal", page: "/saya/jadwal" }} />;
  // The form asks a branch; somebody who works at none (an Owner, Admin Pusat) has no form to jump to.
  const ask = r.workAt.length > 0 ? { label: "Ajukan Cuti atau Izin", href: "#ajukan", icon: <CalendarOff aria-hidden="true" /> } : undefined;
  const holds = (d: MyDay) => d.shifts.length > 0 || d.leave.length > 0 || d.out.length > 0 || d.appointments.length > 0;
  const { several, only } = where(r);
  const about = sub(r.tz, only);
  if (!r.days.some(holds)) {
    return (
      <><ListPage as="section" title={TITLE} subtitle={about} primaryAction={ask} state={{ kind: "empty", art: <JadwalKosongScene />, ...(!r.plans || ask ? { message: "Belum ada jadwal untuk 14 hari ke depan. Hubungi manajer cabang jika seharusnya ada." }
        : { message: "Anda tidak bertugas di cabang tertentu, jadi tidak ada jam kerja di sini. Jadwal semua staf ada di Jadwal Praktik.", action: "Buka Jadwal Praktik", actionHref: "/jadwal-staf" }) }} />{(!r.plans || ask) && <Later r={r} />}<Ajukan r={r} /></>
    );
  }
  const noAppointments = (d: MyDay) => r.appointmentsShown && d.appointments.length === 0;
  const TODAY = <span className="rounded-full bg-tint-select px-2 py-0.5 text-xs font-medium text-tint-ink">Hari ini</span>;
  return (
    <><ListPage as="section" title={TITLE} subtitle={about} primaryAction={ask} state={{ kind: "rows" }}
      secondary={[{ label: "Sampai Bulan Depan", href: "/saya/jadwal?sampai=bulan-depan#bulan-depan", icon: <CalendarDays aria-hidden="true" /> }]}>
      {weeksOf(r.days).map((w, i) => { const week = `${["Minggu ini, ", "Minggu depan, "][i] ?? ""}${weekLabel(mondayOf(w[0].date))}`; return (
        <section key={w[0].date} aria-label={week} className="grid min-w-0 gap-2">
          <h2 className="m-0 text-sm font-semibold text-muted-foreground tabular-nums">{week}</h2>
          <ol aria-label={`Jadwal ${week}`} className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-3 p-0">
            {w.map((d) => !holds(d) ? (
              <li key={d.date} className="flex min-w-0 flex-wrap content-center items-center justify-between gap-x-4 gap-y-1 rounded-[var(--radius-group)] border border-border bg-muted/35 px-4 py-3 text-sm text-muted-foreground">
                <div className="flex min-w-0 flex-wrap items-center gap-2"><h3 className="m-0 text-sm font-medium">{dayLabel(d.date)}</h3>{d.date === r.from && TODAY}</div>
                <span>{offText(d)}</span>
              </li>
            ) : (
              <li key={d.date} className="grid min-w-0 content-start gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2"><h3 className="m-0 text-base font-semibold text-foreground">{dayLabel(d.date)}</h3>{d.date === r.from && TODAY}</div>
                  {d.leave.map((l) => <StatusBadge key={l.branch} tone="warning">{leaveText(l, several)}</StatusBadge>)}
                </div>
                {d.out.map((o) => <p key={`${o.branch}${o.text}`} className="m-0 text-sm font-medium text-warning [overflow-wrap:anywhere]">{`${o.text}${several ? ` di ${o.branch}` : ""}, oleh ${o.by}`}</p>)}
                {(d.shifts.length > 0 || noAppointments(d)) && <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  {d.shifts.length > 0 && <div className="grid min-w-0 gap-1">{d.shifts.map((s) => <p key={`${s.branch}${s.starts}`} className="m-0 text-sm tabular-nums"><span className="sr-only">Jam kerja </span>{shiftText(s, r.tz, several)}</p>)}</div>}
                  {noAppointments(d) && <p className={muted}>Belum ada janji</p>}
                </div>}
                {r.appointmentsShown && d.appointments.length > 0 && (
                  <div className="grid gap-1 border-t border-border pt-2">
                    <p className="m-0 text-xs font-medium text-muted-foreground">Janji</p>
                    <ul aria-label={`Janji ${dayLabel(d.date)}`} className="m-0 grid list-none gap-1 p-0">
                      {d.appointments.map((a) => (
                        <li key={a.id} className="min-w-0">
                          <Link href={`/jadwal/${a.id}`} prefetch={false} className="-mx-2 grid min-h-[var(--target)] min-w-0 content-center rounded-md px-2 py-1 text-sm text-foreground no-underline hover:bg-accent [overflow-wrap:anywhere]">
                            <span><span className="font-medium tabular-nums">{`${time(a.startsAt, a.timezone)}–${time(a.endsAt, a.timezone)}${a.timezone === r.tz ? "" : ` ${ZONE[a.timezone] ?? a.timezone}`}`}</span>{` · ${a.patient}`}</span>
                            <span className="text-xs text-muted-foreground">{[a.service, several && a.branch].filter(Boolean).join(" · ")}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      ); })}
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
