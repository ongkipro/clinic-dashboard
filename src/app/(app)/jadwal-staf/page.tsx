// Jadwal Staf (UX-33, PR-48, T-043): the week of one branch for Owner, Admin Pusat and the manager.
// Sections: branch and week navigation with a role filter; the week grid (Simpan Jadwal); the branch's hours and closures for the week;
// Pengajuan Cuti (asked by the staff on Jadwal Saya, 0384); Cuti & Izin (add, cancel). Other roles see the permission state.
import { cn } from "cn";
import { CalendarSearch, Clock, Plus, Printer } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DashboardCell, DashboardGrid } from "../../../components/dashboard/page";
import { BranchSelect } from "../../../components/shell/branch-select";
import { FormSection } from "../../../components/templates/form-page";
import { WorkRow } from "../../../components/templates/rows";
import { ListPage, PageTitle, RowList } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { Notice } from "../../../components/ui/notice";
import { EmptyState } from "../../../components/ui/states";
import { Announcement, Announcer } from "../../../components/ui/announcer";
import { StatusBadge } from "../../../components/ui/status-badge";
import { DateSteps } from "../jadwal/daftar/view";
import { FilterSelect } from "../jadwal/filter-select";
import { loadJadwal } from "./data";
import { ROSTER_ROLES } from "./roster-staff";
import { mondayOf } from "./week-copy";
import { affectedHref, isDate } from "../jadwal/janji-text";
import { roleName } from "../saya/permintaan/labels";
import { AddLeaveForm, AnswerLeaveRequest, CancelLeave, ReturnFromLeave, WeekForm } from "./forms";
import { ForgetDay, GoToDay } from "./picked-day";
import { DAY_SHORT, dayLabel, LEAVE_LABEL, ROLE_LABEL } from "./labels";
import { AskBranch } from "../pembelian/frame";

export const metadata: Metadata = { title: "Jadwal Praktik" };
type Q = { cabang?: string; minggu?: string; hari?: string; peran?: string; staf?: string; dari?: string; sampai?: string }; // hari: the day a phone opens; staf, dari, sampai: from Janji Terdampak, to fill Catat cuti
const muted = "m-0 text-xs text-muted-foreground";
const HEAD = { title: "Jadwal Praktik", subtitle: "Jam kerja, cuti, dan izin staf cabang per minggu." };
const small = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");
const shift = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadJadwal(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} state={{ kind: "permission", object: "jadwal staf", page: "/jadwal-staf", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage {...HEAD} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal-staf" keep={q} ask="Cabang mana yang ingin dilihat?" about="Jadwal kerja disusun per cabang." /></ListPage>;
  const role = (ROSTER_ROLES as readonly string[]).includes(q.peran ?? "") ? q.peran! : "";
  const staff = role ? p.staff.filter((s) => s.roles.includes(role as never)) : p.staff;
  const away = p.staff.some((s) => s.id === q.staf) && isDate(q.dari) && q.dari >= p.today ? { staff: q.staf!, from: q.dari, to: isDate(q.sampai) ? q.sampai : q.dari } : undefined;
  const href = (o: Partial<Q>) => {
    const u = new URLSearchParams({ cabang: p.branch.id, minggu: p.week, ...(role ? { peran: role } : {}), ...o });
    for (const [k, v] of [...u.entries()]) if (!v) u.delete(k);
    return `/jadwal-staf?${u}`;
  };
  // the day a link asks for (the first empty one); a phone shows one day at a time
  const start = p.days.includes(q.hari ?? "") ? q.hari! : "";
  const scope = `${p.branch.id}|${p.week}|${start}`;
  const opens = start || (p.days.find((d) => d >= p.today) ?? p.days[0]);
  // Monday first, as the grid below; times in the house format "08.00–21.00"; one line when every day is the same.
  const dot = (t: string) => t.replace(":", ".");
  const hours = [1, 2, 3, 4, 5, 6, 0].map((i) => [DAY_SHORT[i], p.hours.filter((h) => h.weekday === i).map((h) => `${dot(h.opens)}–${dot(h.closes)}`).join(", ") || "Tutup"]);
  const sameEveryDay = hours.every(([, h]) => h === hours[0][1]);
  const active = p.leave.filter((l) => !l.cancelledAt);
  const name = (id: string) => p.names[id] ?? "Staf";
  // One row above the grid: its title, "Salin dari Minggu" (part of the form, so the form places the row) and the print link.
  const gridTitle = <h2 id="kisi" className="m-0 text-base font-semibold text-foreground">Jadwal kerja</h2>;
  const print = <Link className={small} href={`/jadwal-staf/cetak?${new URLSearchParams({ cabang: p.branch.id, minggu: p.week })}`}><Printer aria-hidden="true" />Cetak Jadwal</Link>;
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ForgetDay scope={scope} />
      <Announcer>
      <PageTitle {...HEAD} />
      <Announcement />
      <nav aria-label="Pilih cabang, minggu dan peran" className="flex min-w-0 flex-wrap items-center gap-2">
        <DateSteps prev={href({ minggu: shift(p.week, -7) })} next={href({ minggu: shift(p.week, 7) })} today={p.week === mondayOf(p.today) ? undefined : href({ minggu: "" })} pick={{ by: "day", today: p.today, at: p.days[0], until: p.days[6], href: href({ minggu: "TANGGAL" }) }}>
          {`${dayLabel(p.days[0])} – ${dayLabel(p.days[6])}`}
        </DateSteps>
        <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal-staf" keep={{ minggu: p.week, peran: role }} />
        <FilterSelect label="Peran" items={[
          { label: "Semua", href: href({ peran: "", hari: start }), active: !role },
          ...ROSTER_ROLES.map((r) => ({ label: ROLE_LABEL[r], href: href({ peran: r, hari: start }), active: role === r })),
        ]} />
      </nav>

      {p.ends && <Notice tone="todo" action={p.ends.week !== p.week ? <Link className={small} href={href({ minggu: p.ends.week, hari: p.ends.day })}>Buka hari kosong pertama</Link> : staff.length > 0 && <GoToDay scope={scope} start={opens} day={p.ends.day} />}>{p.ends.text}</Notice>}

      {/* ADAPTIVE.md 4.10: the week first; the branch's hours and who is away beside each other under it, on a wide screen beside it. */}
      <DashboardGrid>
        <DashboardCell span={{ t3: 12, t5: 8 }}>
          <section aria-labelledby="kisi" className="grid min-w-0 gap-2">
            {(p.staff.length === 0 || staff.length === 0) && <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">{gridTitle}{print}</div>}
            {p.staff.length === 0
              ? <EmptyState message="Belum ada staf yang ditugaskan di cabang ini." />
              : staff.length === 0
                ? <EmptyState message={`Tidak ada staf dengan peran ${ROLE_LABEL[role]} di cabang ini.`} />
                : <WeekForm key={`${p.branch.id}-${p.week}-${role}`} scope={scope} start={opens} ctx={p.ctx} branch={p.branch.id} week={p.week} days={p.days} today={p.today} staff={staff} all={p.staff} hours={p.hours} before={p.before} shifts={p.shifts} previous={p.previous} closures={p.closures} leave={p.leave} title={gridTitle} print={print} />}
          </section>
        </DashboardCell>
        <DashboardCell span={{ t3: 12, t5: 4 }}>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 @t2/page:@max-t5/page:grid-cols-2">
          <FormSection stacked={!sameEveryDay || p.closures.length > 0} title={`Jam buka & libur ${p.branch.name}`} action={<Link className={small} href={`/pengaturan/cabang/${p.branch.id}#jam`}><Clock aria-hidden="true" />Ubah jam buka dan libur cabang</Link>}
            description={sameEveryDay ? `Setiap hari ${hours[0][1]}${p.closures.length === 0 ? " · tidak ada libur minggu ini" : ""}` : undefined}>
            {!sameEveryDay && (
              <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
                {hours.map(([d, h]) => (
                  <div key={d} className="rounded-lg border border-border p-3">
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
          </FormSection>
          {p.requests.length > 0 && (
            <FormSection id="pengajuan" stacked title="Pengajuan cuti dan izin" description="Diajukan staf dari Jadwal Saya. Belum mengubah jadwal sampai disetujui.">
              <RowList label="Pengajuan cuti dan izin">
                {p.requests.map((r) => {
                  const days = `${dayLabel(r.from)}${r.to !== r.from ? ` – ${dayLabel(r.to)}` : ""}`;
                  return (
                    <WorkRow key={r.id} person staffId={r.staffId} name={r.name} badge={<StatusBadge tone="warning">{LEAVE_LABEL[r.kind]}</StatusBadge>} detail={[roleName(r.role), days, r.note].filter(Boolean).join(" · ")}>
                      <div className="grid min-w-0 gap-2">
                        {r.appointments > 0 && (
                          <p className="m-0 text-sm [overflow-wrap:anywhere]">{`${r.appointments} janji pasien pada hari itu perlu dipindahkan dulu. `}
                            <Link href={affectedHref(p.branch.id, { kind: "staff", id: r.staffId }, r.from, r.to)} className="font-medium text-primary underline-offset-2 hover:underline">Lihat janjinya</Link></p>
                        )}
                        {r.past && <p className="m-0 text-sm">Tanggal mulainya sudah lewat, jadi tidak bisa disetujui. Tolak dengan alasan, lalu catat sendiri hari yang masih berjalan.</p>}
                        {r.own ? <p className="m-0 text-sm text-muted-foreground">Pengajuan Anda sendiri dijawab orang lain: manajer lain, Owner, atau Admin Pusat.</p>
                          : <AnswerLeaveRequest ctx={p.ctx} branch={p.branch.id} r={r} label={`${LEAVE_LABEL[r.kind]} ${r.name} ${days}`} />}
                      </div>
                    </WorkRow>
                  );
                })}
              </RowList>
            </FormSection>
          )}
          <FormSection id="cuti" stacked title="Cuti & izin" description={active.length === 0 ? "Tidak ada staf yang cuti atau izin minggu ini." : "Staf yang tidak hadir minggu ini."}
            action={<Link className={small} href={`/jadwal/terdampak?cabang=${p.branch.id}`}><CalendarSearch aria-hidden="true" />Janji yang terdampak</Link>}>
            {active.length > 0 && (
              <RowList label="Cuti dan izin minggu ini">
                {active.map((l) => {
                  const days = `${dayLabel(l.from)}${l.to !== l.from ? ` – ${dayLabel(l.to)}` : ""}`;
                  const s = p.staff.find((x) => x.id === l.staffId);
                  return (
                    <WorkRow key={l.id} person staffId={l.staffId} name={name(l.staffId)} badge={<StatusBadge tone="warning">{LEAVE_LABEL[l.kind]}</StatusBadge>} detail={`${s ? `${s.roles.map((r) => ROLE_LABEL[r]).join(", ")} · ` : ""}${days} · ${l.reason}`}
                      more={l.from >= p.today ? <CancelLeave ctx={p.ctx} id={l.id} label={`${LEAVE_LABEL[l.kind]} ${name(l.staffId)} ${days}`} />
                        : l.to >= p.today && <ReturnFromLeave ctx={p.ctx} id={l.id} label={`${LEAVE_LABEL[l.kind]} ${name(l.staffId)} ${days}`} />} />
                  );
                })}
              </RowList>
            )}
            {p.staff.length > 0 && (
              <details id="catat-cuti" open={away !== undefined || undefined} className="min-w-0 scroll-mt-20">
                <summary className={cn(small, "w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden")}><Plus aria-hidden="true" />Catat cuti atau izin</summary>
                <div className="mt-4"><AddLeaveForm ctx={p.ctx} branch={p.branch.id} staff={p.staff} today={p.today} start={away} /></div>
              </details>
            )}
          </FormSection>
          </div>
        </DashboardCell>
      </DashboardGrid>
      </Announcer>
    </main>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <>
      <ForgetDay />
      <Suspense fallback={<ListPage {...HEAD} state={{ kind: "loading" }} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </>
  );
}
