// One line per decided request in Notifikasi ("Refund tunai · Rp1.250.000 · Bukti belum ada"), so two decisions on one day are told apart.
// Read from the person's own requests (own_requests, 0200); nothing is stored on the notification. Keyed by the notification: another type
// about the same request (clinical_request_approved, for whoever bills it) gets no line.
import type pg from "pg";
import { ownRequests } from "../../../../modules/approvals/own-requests";
import type { Notification } from "../../../../modules/notifications/notifications";
import { aboutOf, amountOf, titleOf } from "../permintaan/labels";

export async function requestLines(db: pg.ClientBase, rows: Notification[]): Promise<Map<string, string>> {
  const mine = rows.filter((n) => n.type === "request_approved" || n.type === "request_declined");
  if (mine.length === 0) return new Map();
  const own = await ownRequests(db, { ids: mine.map((n) => n.subjectId), limit: mine.length });
  const line = new Map(own.rows.map((r) => [r.id, [titleOf(r), aboutOf(r), amountOf(r), r.decisionReason].filter(Boolean).join(" · ")]));
  return new Map(mine.flatMap((n) => (line.has(n.subjectId) ? [[n.id, line.get(n.subjectId)!]] : [])));
}
