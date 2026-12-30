// Kehadiran (PF-1, PR-48, 0480): who is here today, laid against the roster and the leave of the branch. Owner, Admin Pusat and the manager of the branch.
// What needs an answer stands first: not here yet, not come, late. Under it the Pulang somebody forgot in the week before, and the screens whose code proves the place.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { JadwalKosongScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { FormGuide, FormSection } from "../../../../components/templates/form-page";
import { TableOrRows } from "../../../../components/templates/rows";
import { KpiRow, ListPage, type ListState, RowList } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import type { AttendanceRow } from "../../../../modules/attendance/days";
import { DateSteps } from "../../jadwal/daftar/view";
import { FilterSelect } from "../../jadwal/filter-select";
import { dateText, dayTitle, ZONE } from "../../jadwal/labels";
import { type Day, loadDay, type Q } from "./data";
import { PairScreen, RecordSheet, RevokeScreen } from "./forms";
import { addDays, FILTERS, ORDER, WRITERS } from "./labels";
import { dayColumns, DayRow, PersonForgot, rowKey, type RowsFor } from "./rows";
import { AskBranch } from "../../pembelian/frame";

export const metadata: Metadata = { title: "Kehadiran" };
const HEAD = { title: "Kehadiran", subtitle: "Siapa yang sudah datang, terlambat, atau belum hadir menurut jadwal kerjanya." };
const LINK = "font-medium text-primary underline-offset-2 hover:underline";
const byNeed = (a: AttendanceRow, b: AttendanceRow) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.starts?.getTime() ?? a.came?.getTime() ?? 0) - (b.starts?.getTime() ?? b.came?.getTime() ?? 0) || a.staff.localeCompare(b.staff, "id");

function Screens({ p }: { p: Day }) {
  const none = p.list.screens.length === 0;
  return (
    <FormSection id="layar" stacked title="Layar kode" description={none ? "Pasang satu layar di cabang ini: tablet, TV, atau komputer front office. Kodenya berganti setiap menit; staf memakainya untuk mencatat Datang dan Pulang di Saya."
      : "Kodenya berganti setiap menit dan hanya berlaku untuk cabang ini."}>
      {!none && (
        <ul aria-label="Layar yang dipasangkan" className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0">
          {p.list.screens.map((s) => (
            <li key={s.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span className="grid min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{s.label}<span className="text-xs font-normal text-muted-foreground">{`Dipasangkan ${dateText(new Intl.DateTimeFormat("en-CA", { timeZone: p.list.timezone }).format(s.createdAt))}`}</span></span>
              <RevokeScreen ctx={p.ctx} screen={s.id} label={s.label} only={p.list.screens.length === 1} />
            </li>
          ))}
        </ul>
      )}
      <PairScreen key={p.branch.id} ctx={p.ctx} branch={p.branch.id} prominent={none} />
    </FormSection>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadDay(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} as="section" state={{ kind: "permission", object: "kehadiran staf", page: "/staf/kehadiran", roles: [...WRITERS] as Role[], role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} as="section" state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage {...HEAD} as="section" state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/staf/kehadiran" keep={q} ask="Cabang mana yang ingin dilihat?" about="Kehadiran dicatat per cabang." /></ListPage>;
  const zone = { tz: p.list.timezone, label: ZONE[p.list.timezone] ?? "" };
  const rows = p.list.rows.filter((r) => r.date === p.day).sort(byNeed);
  const forgotten = p.list.rows.filter((r) => r.forgot && r.date !== p.day).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : byNeed(a, b)));
  const filter = FILTERS.find((f) => f.id === q.status) ?? FILTERS[0];
  const shown = rows.filter((r) => filter.has(r.status));
  const count = (id: string) => rows.filter((r) => FILTERS.find((f) => f.id === id)!.has(r.status)).length;
  const href = (o: Partial<Q>) => {
    const u = new URLSearchParams({ cabang: p.branch.id, tanggal: p.day, status: filter.id, ...o });
    if (u.get("status") === "semua") u.delete("status");
    if (u.get("tanggal") === p.today) u.delete("tanggal");
    return `/staf/kehadiran?${u}`;
  };
  const planned = rows.filter((r) => r.status !== "extra" && r.status !== "leave").length;
  const figure = (id: string, label: string, basis: string) => ({ label, value: String(count(id)), basis, ...(count(id) > 0 && filter.id !== id ? { link: { label: "Lihat", href: href({ status: id }) } } : {}) });
  const state: ListState = shown.length > 0 ? { kind: "rows" }
    : rows.length > 0 ? { kind: "filtered-empty", message: "Tidak ada staf untuk filter ini.", clearHref: href({ status: "semua" }) }
    : !p.list.since ? { kind: "empty", message: `${p.branch.name} belum punya layar kode, jadi belum ada yang bisa mencatat Datang.` }
    : p.day < p.list.since ? { kind: "empty", message: `Kehadiran di ${p.branch.name} dicatat sejak ${dateText(p.list.since)}.` }
    : { kind: "empty", message: "Belum ada jadwal kerja pada hari ini.", action: "Buka Jadwal Praktik", actionHref: `/jadwal-staf?cabang=${p.branch.id}`, art: <JadwalKosongScene /> };
  const more: RowsFor = { ctx: p.ctx, branch: p.branch.id, me: p.list.me, role: p.role, write: p.write };
  const late = forgotten.length > 0 && (
    <FormSection id="lupa" stacked title="Lupa Pulang" description="Jam pulangnya belum tercatat, jadi jam hadirnya belum terhitung. Tanyakan, lalu koreksi.">
      <RowList label="Lupa Pulang">{forgotten.map((r) => <PersonForgot key={rowKey(r)} r={r} p={more} />)}</RowList>
    </FormSection>
  );
  return (
    <Announcer>
      <ListPage {...HEAD} as="section" noun="staf" subtitle={`${p.branch.name} · ${dayTitle(p.day)}. Terlambat dihitung setelah ${p.list.tolerance} menit.`} state={state}
        actionSlot={p.list.since ? <RecordSheet ctx={p.ctx} branch={p.branch.id} branchName={p.branch.name} zone={zone} people={p.people} day={p.day} today={p.today} first={addDays(p.today, -92)} /> : undefined}
        figures={planned > 0 ? <KpiRow items={[
          figure("belum", "Belum datang", "Jam kerjanya sudah mulai"), figure("terlambat", "Terlambat", `Lebih dari ${p.list.tolerance} menit`),
          figure("tidak-hadir", "Tidak hadir", "Jam kerjanya selesai tanpa Datang"), figure("hadir", "Hadir", `Dari ${planned} jadwal kerja`),
        ]} /> : undefined}
        branch={<>
          <DateSteps prev={href({ tanggal: addDays(p.day, -1) })} next={href({ tanggal: addDays(p.day, 1) })} today={p.day === p.today ? undefined : href({ tanggal: p.today })} pick={{ by: "day", today: p.today, at: p.day, max: addDays(p.today, 31), href: href({ tanggal: "TANGGAL" }) }}>{dayTitle(p.day)}</DateSteps>
          <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/staf/kehadiran" keep={{ tanggal: p.day === p.today ? undefined : p.day }} />
          {rows.length > 0 && <FilterSelect label="Status" items={FILTERS.filter((f) => f.id === "semua" || f.id === filter.id || count(f.id) > 0).map((f) => ({ label: `${f.label} (${count(f.id)})`, href: href({ status: f.id }), active: f.id === filter.id }))} />}
        </>}
        side={late ? { from: "t5", below: true, content: late } : undefined}>
        <TableOrRows label="Kehadiran" columns={dayColumns(more)} rows={shown} rowKey={rowKey} row={(r) => <DayRow key={rowKey(r)} r={r} p={more} />} />
      </ListPage>
      <Announcement />
      {/* The card of the screens keeps one place in the tree: the address of a new screen is shown once and must outlive the list that appears beside it. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-2"><Screens p={p} />{state.kind !== "rows" && late}
        <FormGuide title="Dari mana angkanya" items={[
          <>Jam kerja, cuti, dan izin berasal dari <Link href={`/jadwal-staf?cabang=${p.branch.id}`} className={LINK}>Jadwal Praktik</Link>.</>,
          <>Toleransi terlambat diatur per cabang di <Link href="/pengaturan/jadwal" className={LINK}>Pengaturan › Jadwal</Link>.</>,
          "Staf mencatat Datang dan Pulang sendiri di Saya › Kehadiran Saya, dengan kode di layar cabang.",
        ]} />
      </div>
    </Announcer>
  );
}

export default function KehadiranPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage {...HEAD} as="section" state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
