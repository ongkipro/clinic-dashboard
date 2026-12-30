// Rekap Kehadiran (PF-1, 0480): the month of one branch per person, for the manager, the owner and finance at the end of the month; with ?staf= the days of one
// person. The same rows as the page of a day (attendance_list); finance reads that somebody was away, not why, and corrects nothing.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { JadwalKosongScene } from "../../../../../components/art/scenes";
import { BranchSelect } from "../../../../../components/shell/branch-select";
import { ROLE_LABEL } from "../../../../../components/shell/nav";
import { type DataColumn, UntilTier } from "../../../../../components/templates/data-table";
import { FILTER_FORM, FilterFields } from "../../../../../components/templates/list-toolbar";
import { PersonCell } from "../../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../../components/templates/rows";
import { KpiRow, ListPage, type ListState } from "../../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../../components/ui/announcer";
import { Field } from "../../../../../components/ui/field";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormCombobox } from "../../../../../components/ui/form-select";
import { type Person, perPerson, totals } from "../../../../../modules/attendance/days";
import { DateSteps } from "../../../jadwal/daftar/view";
import { dateText } from "../../../jadwal/labels";
import { LIMIT_REACHED } from "../../../keuangan/export-refusal";
import { bracketRole } from "../../roles";
import { loadMonth, type Q } from "../data";
import { addMonths, long, monthName, READERS } from "../labels";
import { personColumns, PersonRow, rowKey, type RowsFor } from "../rows";
import { AskBranch } from "../../../pembelian/frame";

export const metadata: Metadata = { title: "Rekap Kehadiran" };
const HEAD = { title: "Rekap Kehadiran", subtitle: "Jadwal, hadir, terlambat, dan jam hadir setiap orang dalam satu bulan." };
const PATH = "/staf/kehadiran/rekap";
const HERE = "Belum pulang"; // the shift still runs, so its hours are not counted yet
const times = (n: number) => (n === 0 ? "-" : String(n));
const late = (p: Person) => (p.late === 0 ? "-" : `${p.late} kali · ${long(p.lateMinutes)}`);
const roleNames = (roles: readonly string[]) => roles.map((r) => ROLE_LABEL[r as Role] ?? r).join(", ");
const inBracket = (roles: readonly string[]) => bracketRole(roles.map((role) => ({ role: role as Role })));

const columns = (href: (staf: string) => string): [DataColumn<Person>, ...DataColumn<Person>[]] => [
  { id: "staf", label: "Staf", cell: (p) => <PersonCell name={p.staff} staffId={p.staffId} role={inBracket(p.roles)} href={href(p.staffId)}
    detail={<><span>{roleNames(p.roles)}</span><UntilTier at="t5">{[p.leave && `cuti atau izin ${p.leave}`, p.extra && `di luar jadwal ${p.extra}`].filter(Boolean).join(" · ")}</UntilTier></>} /> },
  { id: "jadwal", label: "Jadwal", numeric: true, cell: (p) => p.shifts },
  { id: "hadir", label: "Hadir", numeric: true, cell: (p) => p.attended },
  { id: "terlambat", label: "Terlambat", numeric: true, cell: late },
  { id: "absen", label: "Tidak hadir", numeric: true, cell: (p) => times(p.absent) },
  { id: "cuti", label: "Cuti atau izin", numeric: true, at: "t5", cell: (p) => times(p.leave) },
  { id: "luar", label: "Di luar jadwal", numeric: true, at: "t5", cell: (p) => times(p.extra) },
  { id: "lupa", label: "Lupa Pulang", numeric: true, cell: (p) => times(p.forgot) },
  { id: "jam", label: "Jam hadir", numeric: true, cell: (p) => (p.here === 0 ? long(p.minutes) : p.minutes === 0 ? HERE : <span className="grid justify-items-end">{long(p.minutes)}<span className="text-xs text-muted-foreground">{HERE.toLowerCase()}</span></span>) },
];

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadMonth(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} as="section" state={{ kind: "permission", object: "rekap kehadiran", page: PATH, roles: [...READERS] as Role[], role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} as="section" state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage {...HEAD} as="section" state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/staf/kehadiran/rekap" keep={q} ask="Cabang mana yang ingin dilihat?" about="Rekap ini dibaca per cabang." /></ListPage>;
  const people = perPerson(p.list.rows);
  const one = people.find((x) => x.staffId === q.staf);
  const now = p.today.slice(0, 7);
  const href = (o: { bulan?: string; staf?: string }) => {
    const u = new URLSearchParams({ cabang: p.branch.id, bulan: p.month, ...(one ? { staf: one.staffId } : {}), ...o });
    if (u.get("staf") === "") u.delete("staf");
    return `${PATH}?${u}`;
  };
  const sum = one ?? totals(people);
  const state: ListState = people.length === 0
    ? !p.list.since ? { kind: "empty", message: `${p.branch.name} belum punya layar kode, jadi belum ada kehadiran yang dicatat.`, ...(p.write ? { action: "Buka Kehadiran", actionHref: `/staf/kehadiran?cabang=${p.branch.id}` } : {}) }
      : { kind: "empty", message: `Belum ada kehadiran pada ${monthName(p.month)}.`, art: <JadwalKosongScene /> }
    : { kind: "rows" };
  const rows: RowsFor = { ctx: p.ctx, branch: p.branch.id, me: p.list.me, role: p.role, write: p.write };
  const days = one ? p.list.rows.filter((r) => r.staffId === one.staffId) : [];
  const until = p.month === now ? `sampai ${dateText(p.to)}` : "satu bulan penuh";
  return (
    <Announcer>
      <ListPage as="section" noun={one ? "hari kerja" : "staf"} title={one ? one.staff : HEAD.title} back={one ? { label: HEAD.title, href: href({ staf: "" }) } : undefined}
        subtitle={`${p.branch.name} · ${monthName(p.month)}, ${until}.${one ? ` ${roleNames(one.roles)}.` : ""}`} state={state}
        exportHref={people.length > 0 ? `/staf/kehadiran/ekspor?${new URLSearchParams({ cabang: p.branch.id, bulan: p.month })}` : undefined}
        figures={people.length > 0 ? <KpiRow items={[
          { label: "Hadir", value: String(sum.attended), basis: `Dari ${sum.shifts} jadwal kerja` },
          { label: "Terlambat", value: String(sum.late), basis: sum.late > 0 ? long(sum.lateMinutes) : "Tidak ada" },
          { label: "Tidak hadir", value: String(sum.absent), basis: sum.leave > 0 ? `Di luar ${sum.leave} hari cuti atau izin` : "Tanpa cuti atau izin" },
          { label: "Jam hadir", value: long(sum.minutes), basis: [sum.here > 0 && (one ? "Belum pulang, hari ini belum terhitung" : `${sum.here} orang belum pulang, belum terhitung`), sum.forgot > 0 && `${sum.forgot} kali tanpa jam pulang`].filter(Boolean).join(" · ") || "Dari Datang sampai Pulang" },
        ]} /> : undefined}
        branch={<>
          <DateSteps prev={href({ bulan: addMonths(p.month, -1) })} next={p.month === now ? undefined : href({ bulan: addMonths(p.month, 1) })} pick={{ by: "month", at: p.month, max: now, href: href({ bulan: "TANGGAL" }) }}>{monthName(p.month)}</DateSteps>
          <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path={PATH} keep={{ bulan: p.month }} />
        </>}
        toolbar={
          <form method="get" action={PATH} aria-label="Pilih staf" className={FILTER_FORM}>
            <input type="hidden" name="cabang" value={p.branch.id} />
            <input type="hidden" name="bulan" value={p.month} />
            <FilterFields applied={[...(one ? [{ label: `Staf: ${one.staff}`, clearHref: href({ staf: "" }) }] : [])]}>
              <Field label="Staf">{(c) => <FormCombobox {...c} name="staf" defaultValue={one?.staffId ?? ""} searchPlaceholder="Cari nama staf…"><option value="">Semua staf</option>{people.map((x) => <option key={x.staffId} value={x.staffId}>{x.staff}</option>)}</FormCombobox>}</Field>
            </FilterFields>
          </form>
        }>
        {one
          ? <TableOrRows label={`Kehadiran ${one.staff}`} columns={personColumns(rows)} rows={days} rowKey={rowKey} row={(r) => <PersonRow key={rowKey(r)} r={r} p={rows} />} />
          : <TableOrRows label="Rekap per orang" columns={columns((staf) => href({ staf }))} rows={people} rowKey={(x) => x.staffId} row={(x) => (
            <WorkRow key={x.staffId} person staffId={x.staffId} name={x.staff} role={inBracket(x.roles)} href={href({ staf: x.staffId })}
              detail={[roleNames(x.roles), `hadir ${x.attended} dari ${x.shifts} jadwal`, x.late && `terlambat ${late(x)}`, x.absent && `tidak hadir ${x.absent}`, x.leave && `cuti atau izin ${x.leave}`, x.extra && `di luar jadwal ${x.extra}`, x.forgot && `lupa Pulang ${x.forgot}`, x.here > 0 && HERE.toLowerCase(), (x.minutes > 0 || x.here === 0) && long(x.minutes)].filter(Boolean).join(" · ")} />
          )} />}
      </ListPage>
      {q.ekspor === "batas" && <FormNotice answer={{ error: LIMIT_REACHED }} />}
      <Announcement />
    </Announcer>
  );
}

export default function RekapPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage {...HEAD} as="section" state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
