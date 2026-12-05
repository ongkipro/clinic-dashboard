// Jadwal Staf (UX-33, PR-48, T-043): the week of one branch for Owner, Admin Pusat and the manager.
// Sections: branch and week navigation with a role filter; the branch's hours and closures for the week;
// the week grid (Simpan Jadwal); Cuti & Izin (add, cancel). Other roles see the permission state.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { EmptyState, LoadingList, PermissionState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { mondayOf, loadJadwal, ROSTER_ROLES } from "./data";
import { AddLeaveForm, CancelLeave, WeekForm } from "./forms";
import { DAY_SHORT, dayLabel, LEAVE_LABEL, ROLE_LABEL } from "./labels";

export const metadata: Metadata = { title: "Jadwal Staf — Clinic Dashboard" };
type Q = { cabang?: string; minggu?: string; peran?: string };
const muted = "m-0 text-xs text-muted-foreground";
const shift = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto grid w-full max-w-[1280px] min-w-0 grid-cols-[minmax(0,1fr)] gap-5">{children}</main>;
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadJadwal(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <Shell><PageTitle title="Jadwal Staf" /><PermissionState object="jadwal staf" /></Shell>;
  if (p.kind === "no-branch") return <Shell><PageTitle title="Jadwal Staf" /><EmptyState message="Belum ada cabang yang dapat Anda atur." /></Shell>;
  const role = (ROSTER_ROLES as readonly string[]).includes(q.peran ?? "") ? q.peran! : "";
  const staff = role ? p.staff.filter((s) => s.roles.includes(role as never)) : p.staff;
  const href = (o: Partial<Q>) => {
    const u = new URLSearchParams({ cabang: p.branch.id, minggu: p.week, ...(role ? { peran: role } : {}), ...o });
    for (const [k, v] of [...u.entries()]) if (!v) u.delete(k);
    return `/jadwal-staf?${u}`;
  };
  // Monday first, as the grid below; times in the house format "08.00–21.00"; one line when every day is the same.
  const dot = (t: string) => t.replace(":", ".");
  const hours = [1, 2, 3, 4, 5, 6, 0].map((i) => [DAY_SHORT[i], p.hours.filter((h) => h.weekday === i).map((h) => `${dot(h.opens)}–${dot(h.closes)}`).join(", ") || "Tutup"]);
  const sameEveryDay = hours.every(([, h]) => h === hours[0][1]);
  const active = p.leave.filter((l) => !l.cancelledAt);
  const name = (id: string) => p.staff.find((s) => s.id === id)?.name ?? "Staf";
  return (
    <Shell>
      <PageTitle title="Jadwal Staf" />
      <nav aria-label="Pilih cabang, minggu dan peran" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-[var(--radius-group)] border border-border bg-card p-3.5 shadow-xs">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          {p.branches.length > 1 && (
            <LinkTabs
              label="Cabang"
              items={p.branches.map((b) => ({ label: b.name, href: href({ cabang: b.id }), active: b.id === p.branch.id }))}
            />
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Link className={`${buttonVariants({ variant: "outline", size: "sm" })} min-w-[var(--target)] no-underline`} href={href({ minggu: shift(p.week, -7) })} aria-label="Minggu sebelumnya">‹<span className="max-md:sr-only"> Minggu sebelumnya</span></Link>
            <span className="px-2 text-sm font-semibold text-foreground">{dayLabel(p.days[0])} – {dayLabel(p.days[6])}</span>
            <Link className={`${buttonVariants({ variant: "outline", size: "sm" })} min-w-[var(--target)] no-underline`} href={href({ minggu: shift(p.week, 7) })} aria-label="Minggu berikutnya"><span className="max-md:sr-only">Minggu berikutnya </span>›</Link>
            {p.week !== mondayOf(p.today) && <Link className={`${buttonVariants({ variant: "secondary", size: "sm" })} no-underline`} href={href({ minggu: "" })}>Minggu ini</Link>}
          </div>
        </div>
        <div className="min-w-0 border-t border-border pt-2.5">
          <LinkTabs
            label="Peran"
            variant="pills"
            items={[
              { label: "Semua peran", href: href({ peran: "" }), active: !role },
              ...ROSTER_ROLES.map((r) => ({ label: ROLE_LABEL[r], href: href({ peran: r }), active: role === r })),
            ]}
          />
        </div>
      </nav>

      <section aria-labelledby="jam-cabang" className="grid min-w-0 gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="jam-cabang" className="m-0 text-base font-semibold text-foreground">Jam buka & libur {p.branch.name}</h2>
          <Link className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]" href={`/pengaturan/cabang/${p.branch.id}#jam`}>Ubah jam buka dan libur cabang ›</Link>
        </div>
        {sameEveryDay ? (
          <p className="m-0 text-sm text-foreground">{`Setiap hari ${hours[0][1]}${p.closures.length === 0 ? " · tidak ada libur minggu ini" : ""}`}</p>
        ) : (
          <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
            {hours.map(([d, h]) => (
              <div key={d} className="rounded-lg border border-border bg-card p-3 shadow-xs">
                <dt className={muted}>{d}</dt>
                <dd className="tabular m-0 mt-0.5 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{h}</dd>
              </div>
            ))}
          </dl>
        )}
        {!sameEveryDay && p.closures.length === 0 && <p className={muted}>Tidak ada libur minggu ini.</p>}
        {p.closures.length > 0 && (
          <ul aria-label="Libur minggu ini" className="m-0 flex list-none flex-wrap gap-2 p-0">
            {p.closures.map((c) => <li key={c.id}><StatusBadge tone="warning">{`${dayLabel(c.date)}${c.from ? ` ${c.from}–${c.until}` : ""}: ${c.reason}`}</StatusBadge></li>)}
          </ul>
        )}
      </section>

      <section aria-labelledby="kisi" className="grid min-w-0 gap-2">
        <h2 id="kisi" className="m-0 text-base font-semibold text-foreground">Jadwal kerja</h2>
        {p.staff.length === 0
          ? <EmptyState message="Belum ada staf yang ditugaskan di cabang ini." />
          : staff.length === 0
            ? <EmptyState message={`Tidak ada staf dengan peran ${ROLE_LABEL[role]} di cabang ini.`} />
            : <WeekForm key={`${p.branch.id}-${p.week}-${role}`} ctx={p.ctx} branch={p.branch.id} week={p.week} days={p.days} today={p.today} staff={staff} shifts={p.shifts} leave={p.leave} />}
      </section>

      <section aria-labelledby="cuti" className="grid min-w-0 gap-3">
        <h2 id="cuti" className="m-0 text-base font-semibold text-foreground">Cuti & izin</h2>
        {active.length === 0
          ? <p className="m-0">Tidak ada staf yang cuti atau izin minggu ini.</p>
          : (
            <ul aria-label="Cuti dan izin minggu ini" className="m-0 grid list-none gap-3 p-0">
              {active.map((l) => {
                const label = `${LEAVE_LABEL[l.kind]} ${name(l.staffId)} ${dayLabel(l.from)}${l.to !== l.from ? ` – ${dayLabel(l.to)}` : ""}`;
                return (
                  <li key={l.id} className="@container grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-border bg-card p-3 shadow-xs">
                    <span className="font-semibold [overflow-wrap:anywhere]">{label}</span>
                    <p className={`${muted} [overflow-wrap:anywhere]`}>{l.reason}</p>
                    {l.from >= p.today && <CancelLeave ctx={p.ctx} id={l.id} label={label} />}
                  </li>
                );
              })}
            </ul>
          )}
        <div className="rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs"><AddLeaveForm ctx={p.ctx} branch={p.branch.id} staff={p.staff} today={p.today} /></div>
      </section>
    </Shell>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <Suspense fallback={<Shell><PageTitle title="Jadwal Staf" /><LoadingList label="Memuat jadwal staf" /></Shell>}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
