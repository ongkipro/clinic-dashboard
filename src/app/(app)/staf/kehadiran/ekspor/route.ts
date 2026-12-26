// Rekap Kehadiran as CSV (PF-1): GET /staf/kehadiran/ekspor?cabang&bulan. One line per person, then every day of the month as the page shows it. Who reads the
// month may take it along. Counted by RATE-5 and written to the audit log in the transaction of the read.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { UUID } from "../../../../../lib/form";
import { attendanceList } from "../../../../../modules/attendance/attendance";
import { minutesOf, perPerson } from "../../../../../modules/attendance/days";
import { record } from "../../../../../modules/audit/audit";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { listBranches } from "../../../../../modules/org/branches/branches";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { ROLE_LABEL } from "../../../../../components/shell/nav";
import type { Role } from "../../../../../auth/policy";
import { COMMON, refuseExport } from "../../../keuangan/export-refusal";
import { csvCell } from "../../../laporan/_components/export";
import { clock, FORGOT, MONTH, monthDays, monthName, READERS, statusText } from "../labels";

const roleNames = (roles: readonly string[]) => roles.map((r) => ROLE_LABEL[r as Role] ?? r).join(", ");

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const [branch, month] = [q.get("cabang") ?? "", q.get("bulan") ?? ""];
  const refuse = (status: number, why: readonly [string, string]) => refuseExport(req, "/staf/kehadiran/rekap", status, why, { ...(UUID.test(branch) && { cabang: branch }), ...(MONTH.test(month) && { bulan: month }) });
  if (!UUID.test(branch) || !MONTH.test(month)) return refuse(400, COMMON[400]);
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(404, COMMON[404]);
  const c = rc.active.context;
  if (!READERS.has(c.actingRole)) return refuse(403, COMMON[403]);
  try {
    const list = await withTenantContext(await appPool(), c, async (db) => {
      await exportAllowance(db); // RATE-5
      const b = (await listBranches(db)).find((x) => x.id === branch);
      if (!b) return null;
      const today = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d`, [b.timezone])).rows[0].d as string;
      const { from, to } = monthDays(month, today);
      const r = await attendanceList(db, branch, from, to);
      await record(db, { action: "export", objectKind: "report", objectId: branch, reasonCode: "attendance_exported" });
      return r;
    });
    if (!list) return refuse(404, COMMON[404]);
    const tz = list.timezone;
    const line = (cells: (string | number | null)[]) => cells.map((x) => (typeof x === "number" ? String(x) : csvCell(x ?? ""))).join(",");
    const body = [
      line(["Rekap Kehadiran", list.branch]), line(["Bulan", monthName(month)]), line(["Toleransi terlambat (menit)", list.tolerance]), "",
      line(["Staf", "Peran", "Jadwal", "Hadir", "Terlambat (kali)", "Terlambat (menit)", "Tidak hadir", "Cuti atau izin", "Di luar jadwal", "Lupa Pulang", "Dikoreksi", "Jam hadir (menit)"]),
      ...perPerson(list.rows).map((p) => line([p.staff, roleNames(p.roles), p.shifts, p.attended, p.late, p.lateMinutes, p.absent, p.leave, p.extra, p.forgot, p.corrected, p.minutes])), "",
      line(["Tanggal", "Staf", "Jadwal mulai", "Jadwal selesai", "Datang", "Pulang", "Status", "Terlambat (menit)", "Pulang lebih awal (menit)", "Jam hadir (menit)", "Catatan"]),
      ...list.rows.map((r) => line([r.date, r.staff, clock(r.starts, tz), clock(r.ends, tz), clock(r.came, tz), clock(r.left, tz), statusText(r), r.status === "late" ? r.late : 0, r.early, minutesOf(r), [r.forgot && FORGOT, r.corrected && "Dikoreksi"].filter(Boolean).join(", ")])),
    ].join("\r\n");
    return new Response(`\uFEFF${body}\r\n`, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="kehadiran-${month}.csv"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(403, COMMON[403]);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(429, COMMON[429]);
    if (e instanceof CommandError) return refuse(404, COMMON[404]);
    throw e;
  }
}
