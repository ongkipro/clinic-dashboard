// Jadwal Dokter (q-market-1): "dr. X praktik kapan dan di cabang mana?" for the front desk, Central CS and BC, who cannot open Jadwal Staf. The next
// 14 days over all branches, per doctor or per branch, with a text to send. Working hours, not free slots. A read only.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { JadwalKosongScene } from "../../../../components/art/scenes";
import { SectionCard, ShowMore } from "../../../../components/dashboard/section-card";
import { branchHref, BranchSelect } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { CopyText } from "../../../../components/ui/copy-text";
import type { DoctorSchedule, ScheduleBranch, ScheduleDoctor } from "../../../../modules/scheduling/rosters/doctors";
import { dayLabel } from "../labels";
import { loadDoctors } from "./data";
import { bookHref, branchDays, branchText, type Day, doctorDay, type DoctorPlace, doctorPlaces, doctorText, period, STATE_TEXT } from "./schedule";

export const metadata: Metadata = { title: "Jadwal Dokter" };
type Q = { cari?: string; tampilan?: string; cabang?: string };
const PATH = "/jadwal/dokter";
const HEAD = { title: "Jadwal Dokter", subtitle: "Jam praktik dokter di semua cabang untuk 14 hari ke depan." };
const link = "font-medium text-primary underline-offset-2 hover:underline";

const days = (list: readonly string[]) => list.map(dayLabel).join("; ");

// Where this role cannot book, whom to send the patient to.
function Contact({ b }: { b: ScheduleBranch }) {
  return (
    <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
      <span className="font-medium text-foreground">Janji di {b.name}</span>{" lewat cabangnya: "}
      {b.whatsapp ? <a className={link} href={`https://wa.me/${b.whatsapp.slice(1)}`} target="_blank" rel="noreferrer">WhatsApp {b.whatsapp}</a> : "nomor WhatsApp cabang belum diisi"}
      {b.address && ` · ${b.address}`}
    </p>
  );
}

function DoctorCard({ d, places }: { d: ScheduleDoctor; places: DoctorPlace[] }) {
  const rows = places.flatMap(({ branch, days: list }) => list.filter((x) => x.state === "work").map((x) => ({ branch, day: x }))).sort((a, b) => a.day.date.localeCompare(b.day.date) || a.day.hours.localeCompare(b.day.hours));
  // A day counts as away or closed only when no branch has hours for it; what is not entered is said apart.
  const rest = (state: Day["state"]) => {
    const all = [...new Set(places.flatMap((p) => p.days.map((x) => x.date)))].sort();
    return all.filter((date) => !rows.some((r) => r.day.date === date)).filter((date) => {
      const said = places.flatMap((p) => p.days.filter((x) => x.date === date).map((x) => x.state));
      return state === (said.includes("unknown") ? "unknown" : said.includes("off") ? "off" : "closed");
    });
  };
  // A week at once; the second week opens in place, so one full doctor does not push the next one out of sight.
  const week = [...new Set(places.flatMap((p) => p.days.map((x) => x.date)))].sort()[6];
  // One row per day, its hours under each other: the day is said once.
  const dates = [...new Set(rows.map((r) => r.day.date))];
  const first = dates.filter((x) => x <= week).length || dates.length;
  const item = (date: string) => (
    <li key={date} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 py-1.5">
      <span className="tabular min-w-24 pt-1.5 text-sm leading-5 font-medium">{dayLabel(date)}</span>
      <div className="grid min-w-0 flex-[1_1_13rem] gap-1">
        {rows.filter((r) => r.day.date === date).map(({ branch, day }) => (
          <div key={branch.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3">
            <span className="grid min-w-0 flex-[1_1_8rem]">
              <span className="tabular text-sm">{day.hours}</span>
              {places.length > 1 && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{branch.name}</span>}
            </span>
            {branch.book && <Link href={bookHref(branch.id, day.date, d.id)} prefetch={false} className={cn(link, "inline-flex min-h-[var(--target)] items-center text-sm no-underline")}>Buat Janji<span className="sr-only">{` dengan ${d.name}, ${dayLabel(day.date)}, ${branch.name}`}</span></Link>}
          </div>
        ))}
      </div>
    </li>
  );
  return (
    <SectionCard className="h-auto" id={`d-${d.id}`} title={d.name} description={places.map((p) => p.branch.name).join(" · ")}>
      {rows.length === 0
        ? <p className="m-0 text-sm">{rest("off").length > 0 ? `Tidak praktik sampai ${dayLabel(rest("off").at(-1)!)}.` : "Jadwal belum diisi untuk 14 hari ke depan."}</p>
        : (
          <>
          <ul aria-label={`Hari praktik ${d.name}`} className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {dates.slice(0, first).map(item)}
          </ul>
          {dates.length > first && <ShowMore n={dates.length - first}><ul aria-label={`Hari praktik ${d.name}, minggu kedua`} className="m-0 grid min-w-0 list-none divide-y divide-border p-0">{dates.slice(first).map(item)}</ul></ShowMore>}
          </>
        )}
      {rows.length > 0 && (["off", "closed", "unknown"] as const).map((k) => rest(k).length > 0 && (
        <p key={k} className="m-0 text-xs text-muted-foreground"><span className="font-medium text-foreground">{STATE_TEXT[k]}:</span> {days(rest(k))}</p>
      ))}
      {places.filter((p) => !p.branch.book && rows.some((r) => r.branch.id === p.branch.id)).map((p) => <Contact key={p.branch.id} b={p.branch} />)}
      {rows.length > 0 && <div className="mt-auto flex min-w-0 flex-wrap pt-1"><CopyText size="sm" text={doctorText(d, places)} name={`jadwal ${d.name}`} /></div>}
    </SectionCard>
  );
}

function ByBranch({ p, b }: { p: DoctorSchedule; b: ScheduleBranch }) {
  const doctors = p.doctors.filter((d) => d.branches.includes(b.id));
  const cell = (d: ScheduleDoctor, date: string) => {
    const x = doctorDay(d, b, date);
    if (x.state !== "work") return <span className="text-muted-foreground">{x.hours}</span>;
    return b.book
      ? <Link href={bookHref(b.id, date, d.id)} prefetch={false} className={cn("tabular", link)}>{x.hours}<span className="sr-only">{`, buat janji dengan ${d.name}, ${dayLabel(date)}`}</span></Link>
      : <span className="tabular">{x.hours}</span>;
  };
  const columns: [DataColumn<string>, ...DataColumn<string>[]] = [
    { id: "hari", label: "Hari", cell: (d) => <span className="tabular whitespace-nowrap font-medium">{dayLabel(d)}</span> },
    ...doctors.map((d) => ({ id: d.id, label: d.name, cell: (date: string) => cell(d, date) })),
  ];
  return (
    <div className="grid min-w-0 gap-3">
      <TableOrRows label={`Dokter di ${b.name}`} columns={columns} rows={branchDays(b, p.days)} rowKey={(d) => d} wide={doctors.length > 3} row={(date) => (
        <li key={date} className="grid min-w-0 gap-1 px-[16px] py-3">
          <span className="tabular text-sm font-medium">{dayLabel(date)}</span>
          {doctors.map((d) => <span key={d.id} className="flex min-w-0 flex-wrap justify-between gap-x-3 text-sm"><span className="min-w-0 [overflow-wrap:anywhere]">{d.name}</span>{cell(d, date)}</span>)}
        </li>
      )} />
      {!b.book && <Contact b={b} />}
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const r = await loadDoctors();
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "jadwal dokter", page: PATH, role: r.role }} />;
  const p = r.schedule;
  const b = p.branches.find((x) => x.id === q.cabang) ?? p.branches.find((x) => x.id === r.ctx.b) ?? p.branches[0];
  if (!b) return <ListPage as="section" {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Jadwal tampil setelah klinik punya cabang." }} />;
  if (p.doctors.length === 0) return <ListPage as="section" {...HEAD} state={{ kind: "empty", art: <JadwalKosongScene />, message: "Belum ada dokter di cabang mana pun. Dokter ditambahkan pemilik di Staf." }} />;
  const branchView = q.tampilan === "cabang";
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const found = p.doctors.filter((d) => d.name.toLocaleLowerCase("id").includes(cari.toLocaleLowerCase("id")));
  const here = p.doctors.filter((d) => d.branches.includes(b.id));
  const views = [{ label: "Per Dokter", href: PATH, active: !branchView }, { label: "Per Cabang", href: branchHref(PATH, b.id, { tampilan: "cabang" }), active: branchView }];
  const subtitle = `${period(branchDays(b, p.days))}. Ini jam praktik, bukan slot kosong.`;
  if (branchView) {
    return (
      <ListPage as="section" title={HEAD.title} subtitle={subtitle} filters={views}
        branch={<BranchSelect ctx={{ b: "" }} branches={p.branches} active={b.id} path={PATH} keep={{ tampilan: "cabang" }} />}
        actionSlot={here.length > 0 ? <CopyText text={branchText(b, here, branchDays(b, p.days))} name={`jadwal dokter ${b.name}`} /> : undefined}
        state={here.length === 0 ? { kind: "filtered-empty", message: `Belum ada dokter yang bertugas di ${b.name}.`, clearHref: PATH } : { kind: "rows" }}>
        <ByBranch p={p} b={b} />
      </ListPage>
    );
  }
  return (
    <ListPage as="section" title={HEAD.title} subtitle={subtitle} filters={views}
      search={{ name: "cari", label: "Cari nama dokter", value: cari || undefined, action: PATH }}
      state={found.length === 0 ? { kind: "filtered-empty", message: `Tidak ada dokter bernama "${cari}".`, clearHref: PATH } : { kind: "rows" }}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t3/page:grid-cols-2 @t5/page:grid-cols-3">
        {/* who practises first: a short card beside a long one leaves half the page empty */}
        {found.map((d) => ({ d, places: doctorPlaces(p, d) })).map((x) => ({ ...x, none: !x.places.some((y) => y.days.some((z) => z.state === "work")) })).sort((x, y) => Number(x.none) - Number(y.none)).map((x) => <DoctorCard key={x.d.id} d={x.d} places={x.places} />)}
      </div>
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
