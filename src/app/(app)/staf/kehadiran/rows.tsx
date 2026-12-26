// The rows of Kehadiran on the page of a day and in the month of one person: who, the roster, Datang and Pulang, how it went, and Koreksi. No client code.
import { type DataColumn, UntilTier } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { WorkRow } from "../../../../components/templates/rows";
import type { Role } from "../../../../auth/policy";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { AttendanceRow } from "../../../../modules/attendance/days";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { dayLabel, ZONE } from "../../jadwal/labels";
import { bracketRole } from "../roles";
import { CorrectionSheet, type RowForm } from "./forms";
import { clock, entryText, FORGOT, hours, STATUS, statusText } from "./labels";

export type RowsFor = { ctx: RenderedContext; branch: string; me: string; role: string; write: boolean };
const roleName = (r: string) => ROLE_LABEL[r as Role] ?? r;
const hhmm = (d: Date | null, tz: string) => (d ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(d) : "");

/** What Koreksi needs of a row; the words are made here, so the browser gets no roles and no zones to work with. */
export const rowForm = (r: AttendanceRow): RowForm => ({
  staffId: r.staffId, name: r.staff, date: r.date, day: dayLabel(r.date), hours: hours(r),
  stays: r.stays.map((s) => {
    const e = s.entries.at(-1);
    const [came, left] = [hhmm(e?.came ?? null, r.timezone), hhmm(e?.left ?? null, r.timezone)];
    return { id: s.id, came, left, absent: !came, label: came ? `${came.replace(":", ".")}–${left ? left.replace(":", ".") : "belum pulang"}` : "Tidak datang", lines: s.entries.map((x) => entryText(x, r.timezone, roleName)) };
  }),
});
// Nobody corrects their own hours except the Owner (attendance_correct); a shift that has not begun has nothing to correct.
const may = (r: AttendanceRow, p: RowsFor) => p.write && (r.staffId !== p.me || p.role === "owner") && (r.status !== "upcoming" || r.stays.length > 0);
const Fix = ({ r, p }: { r: AttendanceRow; p: RowsFor }) =>
  may(r, p) ? <CorrectionSheet ctx={p.ctx} branch={p.branch} zone={{ tz: r.timezone, label: ZONE[r.timezone] ?? "" }} row={rowForm(r)} /> : null;
const Status = ({ r }: { r: AttendanceRow }) => (
  <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
    <StatusBadge tone={STATUS[r.status].tone}>{statusText(r)}</StatusBadge>
    {r.forgot && <StatusBadge tone="warning">{FORGOT}</StatusBadge>}
  </span>
);
const came = (r: AttendanceRow) => clock(r.came, r.timezone) ?? "-";
const left = (r: AttendanceRow) => clock(r.left, r.timezone) ?? (r.open && !r.forgot ? "Belum" : "-");
const fixed = (r: AttendanceRow) => (r.corrected ? "Dikoreksi" : "");
const key = (r: AttendanceRow) => `${r.staffId}-${r.date}-${r.starts?.getTime() ?? r.came?.getTime() ?? ""}`;
export { key as rowKey };

const hoursOf = (r: AttendanceRow) => hours(r) ?? "Di luar jadwal";
const times: DataColumn<AttendanceRow>[] = [
  { id: "datang", label: "Datang", numeric: true, cell: came },
  { id: "pulang", label: "Pulang", numeric: true, cell: left },
];
const last = (p: RowsFor): DataColumn<AttendanceRow>[] => [
  { id: "status", label: "Status", cell: (r) => <span className="grid min-w-0 gap-1"><Status r={r} />{r.corrected && <span className="text-xs text-muted-foreground">Dikoreksi</span>}</span> },
  ...(p.write ? [{ id: "aksi", label: "Aksi", numeric: true, cell: (r: AttendanceRow) => <Fix r={r} p={p} /> }] : []),
];

export const dayColumns = (p: RowsFor): [DataColumn<AttendanceRow>, ...DataColumn<AttendanceRow>[]] => [
  { id: "staf", label: "Staf", cell: (r) => <PersonCell name={r.staff} staffId={r.staffId} role={bracketRole(r.roles.map((x) => ({ role: x as Role })))} href={`/staf/kehadiran/rekap?${new URLSearchParams({ cabang: p.branch, bulan: r.date.slice(0, 7), staf: r.staffId })}`}
    detail={<><span>{r.roles.map(roleName).join(", ")}</span><UntilTier at="t4">{`Jadwal ${hoursOf(r)}`}</UntilTier></>} /> },
  { id: "jadwal", label: "Jadwal", at: "t4", cell: hoursOf },
  ...times, ...last(p),
];
export const DayRow = ({ r, p }: { r: AttendanceRow; p: RowsFor }) => (
  <WorkRow person staffId={r.staffId} name={r.staff} role={bracketRole(r.roles.map((x) => ({ role: x as Role })))} badge={<Status r={r} />} next={<Fix r={r} p={p} />}
    href={`/staf/kehadiran/rekap?${new URLSearchParams({ cabang: p.branch, bulan: r.date.slice(0, 7), staf: r.staffId })}`}
    detail={[r.roles.map(roleName).join(", "), `jadwal ${hours(r) ?? "tidak ada"}`, r.came && `datang ${came(r)}`, r.left ? `pulang ${left(r)}` : r.open && !r.forgot && "belum pulang", fixed(r).toLowerCase()].filter(Boolean).join(" · ")} />
);

/** One person, day under day. */
export const personColumns = (p: RowsFor): [DataColumn<AttendanceRow>, ...DataColumn<AttendanceRow>[]] => [
  { id: "tanggal", label: "Tanggal", cell: (r) => dayLabel(r.date) },
  { id: "jadwal", label: "Jadwal", cell: hoursOf },
  ...times, ...last(p),
];
export const PersonRow = ({ r, p }: { r: AttendanceRow; p: RowsFor }) => (
  <WorkRow name={dayLabel(r.date)} badge={<Status r={r} />} next={<Fix r={r} p={p} />}
    detail={[`jadwal ${hours(r) ?? "tidak ada"}`, r.came && `datang ${came(r)}`, r.left ? `pulang ${left(r)}` : r.open && !r.forgot && "belum pulang", fixed(r).toLowerCase()].filter(Boolean).join(" · ")} />
);
/** A Pulang that is missing from an earlier day: the name first, then the day. */
export const PersonForgot = ({ r, p }: { r: AttendanceRow; p: RowsFor }) => (
  <WorkRow person staffId={r.staffId} name={r.staff} role={bracketRole(r.roles.map((x) => ({ role: x as Role })))} next={<Fix r={r} p={p} />} detail={`${dayLabel(r.date)} · datang ${came(r)}${hours(r) ? ` · jadwal ${hours(r)}` : ""}`} />
);
