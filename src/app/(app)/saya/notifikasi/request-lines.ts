// One line per decided request in Notifikasi ("Refund tunai · Rp1.250.000 · Bukti belum ada"), so two decisions on one day are told apart.
// Read from the person's own requests (own_requests, 0200); nothing is stored on the notification. Keyed by the notification: another type
// about the same request (clinical_request_approved, for whoever bills it) gets no line.
import type pg from "pg";
import { ownRequests } from "../../../../modules/approvals/own-requests";
import type { Notification } from "../../../../modules/notifications/notifications";
import { time, ZONE } from "../../jadwal/labels";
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

export async function requestLines(db: pg.ClientBase, rows: Notification[], role: string): Promise<Map<string, string>> {
  const intake = await intakeLines(db, rows, role);
  const mine = rows.filter((n) => n.type === "request_approved" || n.type === "request_declined");
  if (mine.length === 0) return new Map(intake);
  const own = await ownRequests(db, { ids: mine.map((n) => n.subjectId), limit: mine.length });
  const line = new Map(own.rows.map((r) => [r.id, [titleOf(r), aboutOf(r), amountOf(r), r.decisionReason].filter(Boolean).join(" · ")]));
  return new Map([...intake, ...mine.flatMap((n): [string, string][] => (line.has(n.subjectId) ? [[n.id, line.get(n.subjectId)!]] : []))]);
}
