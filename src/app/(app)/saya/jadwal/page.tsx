// Jadwal Saya (Saya › Jadwal Saya, 19:229; HYG-NAV-1): the caller's own shifts and leave for the next 14 days and, for performers, their
// own appointments at the active branch. Read only; schedules are set in Jadwal Praktik (UX-33).
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { JadwalKosongScene } from "../../../../components/art/scenes";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadJadwalSaya } from "./data";
import { LEAVE } from "./model";

export const metadata: Metadata = { title: "Jadwal Saya — Clinic Dashboard" };
const TITLE = "Jadwal Saya";
const SUB = "Jam praktik, cuti dan janji Anda 14 hari ke depan (WIB).";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
// House time format "08.00" for the DB "08:00" shift strings, same as the appointment times.
const hm = (t: string) => t.slice(0, 5).replace(":", ".");
const label = "m-0 text-xs font-medium text-muted-foreground";
const time = (d: Date) => new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Jakarta" }).format(d);

async function Body() {
  const r = await loadJadwalSaya();
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "jadwal", page: "/saya/jadwal" }} />;
  const busy = r.days.filter((d) => d.shifts.length || d.leave || d.appointments.length);
  if (busy.length === 0) {
    return (
      <ListPage as="section" title={TITLE} subtitle={SUB} state={{ kind: "empty", art: <JadwalKosongScene />, message: "Belum ada jadwal untuk 14 hari ke depan. Hubungi manajer cabang jika seharusnya ada." }} />
    );
  }
  const elsewhere = r.appointmentsShown && busy.some((d) => d.shifts.some((s) => s.branch !== r.activeBranch));
  return (
    <ListPage as="section" title={TITLE} subtitle={SUB} state={{ kind: "rows" }}
      // Appointments are read at the active branch only; a shift elsewhere may still be booked.
      toolbar={elsewhere && (
        <p className={muted}>{`Janji yang tampil hanya di ${r.activeBranch ?? "cabang aktif"}. Untuk janji di cabang lain, `}<Link href="/saya/cabang" className="inline-flex min-h-[var(--target)] items-center font-medium text-primary no-underline hover:underline">ganti cabang</Link></p>
      )}>
      <ol aria-label="Jadwal per hari" className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-4 p-0">
        {busy.map((d) => (
          <li key={d.date} className="grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-base font-semibold text-foreground">{dayLabel(d.date)}</h2>
              {d.leave && <StatusBadge tone="warning">{`${LEAVE[d.leave.kind] ?? d.leave.kind} · ${d.leave.branch}`}</StatusBadge>}
            </div>
            {d.shifts.length > 0 && (
              <div className="grid gap-1">
                <p className={label}>Jam praktik</p>
                {d.shifts.map((s) => <p key={`${s.branch}${s.starts}`} className="m-0 text-sm tabular-nums">{`${hm(s.starts)}–${hm(s.ends)} · ${s.branch}`}</p>)}
              </div>
            )}
            {r.appointmentsShown && (
              <div className="grid gap-1 border-t border-border pt-3">
                <p className={label}>Janji{r.activeBranch ? ` di ${r.activeBranch}` : ""}</p>
                {d.appointments.length > 0 ? (
                  <ul aria-label={`Janji ${dayLabel(d.date)}`} className="m-0 grid list-none gap-1 p-0">
                    {d.appointments.map((a) => (
                      <li key={a.startsAt.toISOString() + a.patient} className="min-w-0 text-sm [overflow-wrap:anywhere]">
                        <span className="font-medium tabular-nums">{`${time(a.startsAt)}–${time(a.endsAt)}`}</span>{` · ${a.service} · ${a.patient}`}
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
    </ListPage>
  );
}

export default function JadwalSayaPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat jadwal" />}><Body /></Suspense>
    </main>
  );
}
