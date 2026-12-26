// One line per decided request in Notifikasi ("Refund tunai · Rp1.250.000 · Bukti belum ada"), so two decisions on one day are told apart.
// Also: which visit an intake belongs to, who asks for leave and for when, which treatment a site text is about, which product or device a notice is about.
// Read from the person's own requests (own_requests, 0200); nothing is stored on the notification. Keyed by the notification: another type
// about the same request (clinical_request_approved, for whoever bills it) gets no line.
import type pg from "pg";
import { logFailure } from "../../../../lib/log";
import { ownRequests } from "../../../../modules/approvals/own-requests";
import type { Notification } from "../../../../modules/notifications/notifications";
import { openLeaveRequests } from "../../../../modules/scheduling/rosters/rosters";
import { time, ZONE } from "../../jadwal/labels";
import { WRITERS as ROSTER } from "../../jadwal-staf/data";
import { dayLabel, LEAVE_LABEL } from "../../jadwal-staf/labels";
import { aboutOf, amountOf, titleOf } from "../permintaan/labels";

// "Antrean A007 · datang 09.15" beside "Intake pasien siap" (N2, intake_notice_visits 0337): several patients waiting at once are told apart without a name.
async function intakeLines(db: pg.ClientBase, rows: Notification[], role: string): Promise<[string, string][]> {
  const mine = rows.filter((n) => n.type === "intake_ready");
  if (mine.length === 0 || !["doctor", "facility_head"].includes(role)) return [];
  const r = (await db.query(`select intake_notice_visits($1::uuid[]) as r`, [mine.map((n) => n.subjectId)])).rows[0].r as Record<string, { number: string | null; at: string; timezone: string }>;
  return mine.flatMap((n): [string, string][] => {
    const v = r[n.subjectId];
    if (!v) return [];
    const at = `datang ${time(new Date(v.at), v.timezone)} ${ZONE[v.timezone] ?? ""}`.trim();
    return [[n.id, v.number ? `Antrean ${v.number} · ${at}` : `${at[0].toUpperCase()}${at.slice(1)}`]];
  });
}

// "Rina Oktaviani · Cuti · 3 Jan 2027 – 5 Jan 2027" beside a leave that waits: who asks, and for when. Only what still waits has a line (leave_request_list).
async function leaveLines(db: pg.ClientBase, rows: Notification[], role: string): Promise<[string, string][]> {
  const mine = rows.filter((n) => n.type === "leave_requested" && n.open && n.branchId);
  if (mine.length === 0 || !ROSTER.includes(role)) return [];
  const asked = new Map<string, string>();
  for (const branch of new Set(mine.map((n) => n.branchId!))) for (const r of await openLeaveRequests(db, branch))
    asked.set(r.id, [r.name, LEAVE_LABEL[r.kind] ?? "Cuti atau izin", r.from === r.to ? dayLabel(r.from) : `${dayLabel(r.from)} – ${dayLabel(r.to)}`].join(" · "));
  return mine.flatMap((n): [string, string][] => (asked.has(n.subjectId) ? [[n.id, asked.get(n.subjectId)!]] : []));
}

// The treatment a site text is about.
async function siteLines(db: pg.ClientBase, rows: Notification[]): Promise<[string, string][]> {
  const mine = rows.filter((n) => n.type === "site_text_waiting");
  if (mine.length === 0) return [];
  const names = new Map((await db.query<{ item_id: string; name: string }>(`select item_id, name from catalog_versions where state = 'active' and item_id = any($1::uuid[])`, [mine.map((n) => n.subjectId)])).rows.map((x) => [x.item_id, x.name]));
  return mine.flatMap((n): [string, string][] => (names.has(n.subjectId) ? [[n.id, names.get(n.subjectId)!]] : []));
}

// The product or device: seven lines "Izin edar produk hampir habis" are told apart. The caller's own rows (RLS); one they may not read has no line.
async function thingLines(db: pg.ClientBase, rows: Notification[]): Promise<[string, string][]> {
  const of = (kind: string) => [...new Set(rows.filter((n) => n.subjectKind === kind).map((n) => n.subjectId))];
  const ask = [of("stock_item"), of("branch_device"), of("device_schedule")];
  if (ask.every((x) => x.length === 0)) return [];
  const names = new Map((await db.query<{ id: string; name: string }>(
    `select i.id, v.name from stock_items i join catalog_versions v on v.item_id = i.catalog_item_id and v.state = 'active' where i.id = any($1::uuid[])
     union all select d.id, d.label from branch_devices d where d.id = any($2::uuid[])
     union all select x.id, d.label from device_schedules x join branch_devices d on d.id = x.device_id where x.id = any($3::uuid[])`, ask)).rows.map((x) => [x.id, x.name]));
  return rows.flatMap((n): [string, string][] => (["stock_item", "branch_device", "device_schedule"].includes(n.subjectKind) && names.has(n.subjectId) ? [[n.id, names.get(n.subjectId)!]] : []));
}

// The product and the batch of a stock notice (stock_notice_things, 0626): the notice's own reader only. Without it the notice still stands, so a failed read is
// logged and leaves no line.
const dated = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
async function stockLines(db: pg.ClientBase, rows: Notification[]): Promise<[string, string][]> {
  const mine = rows.filter((n) => n.subjectKind === "stock_alert");
  if (mine.length === 0) return [];
  await db.query("savepoint stock_notices");
  try {
    const found = (await db.query<{ id: string; name: string; batch_no: string | null; expiry: string | null }>(`select id, name, batch_no, expiry::text from stock_notice_things($1::uuid[])`, [mine.map((n) => n.id)])).rows;
    await db.query("release savepoint stock_notices");
    return found.map((x) => [x.id, [x.name, x.batch_no && `Batch ${x.batch_no}`, x.expiry && `kedaluwarsa ${dated.format(new Date(`${x.expiry}T00:00:00Z`))}`].filter(Boolean).join(" · ")]);
  } catch (e) {
    await db.query("rollback to savepoint stock_notices");
    logFailure("notifikasi: stock notices could not be read", e);
    return [];
  }
}

export async function requestLines(db: pg.ClientBase, rows: Notification[], role: string): Promise<Map<string, string>> {
  const intake = [...(await intakeLines(db, rows, role)), ...(await leaveLines(db, rows, role)), ...(await siteLines(db, rows)), ...(await thingLines(db, rows)), ...(await stockLines(db, rows))];
  const mine = rows.filter((n) => ["request_approved", "request_declined", "request_ended"].includes(n.type));
  if (mine.length === 0) return new Map(intake);
  const own = await ownRequests(db, { ids: mine.map((n) => n.subjectId), limit: mine.length });
  const line = new Map(own.rows.map((r) => [r.id, [titleOf(r), aboutOf(r), amountOf(r), r.decisionReason].filter(Boolean).join(" · ")]));
  return new Map([...intake, ...mine.flatMap((n): [string, string][] => (line.has(n.subjectId) ? [[n.id, line.get(n.subjectId)!]] : []))]);
}
