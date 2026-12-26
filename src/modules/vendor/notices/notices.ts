// Konsol Vendor › Gangguan & Pengumuman (0399). The console functions check role, network and second factor, log every outcome and re-check the
// caller before every exit. Nothing is sent: a clinic reads its open notices in the app (openNotices), bound to its own clinic.
import type pg from "pg";
import { call, type ConsoleCall } from "../tenants/tenants";
import type { NoticeKind, NoticeState } from "./labels";

export type Notice = {
  id: string; kind: NoticeKind; title: string; body: string; audience: "all" | "chosen"; parts: string[]; starts_at: string; ends_at: string | null; state: NoticeState;
  version: number; created_at: string; created_by: string | null; published_at: string | null; published_by: string | null; closed_at: string | null;
  clinics: { id: string; name: string | null }[];
  // Absent for a role that does not work on it (Penyiapan, Keuangan).
  personal_data?: boolean | null; known_at?: string | null; told_at?: string | null; told_how?: string | null; told_to?: string | null;
};
export type NoticeRecord = { personal_data: boolean; known_at: string | null; told_at: string | null; told_how: string | null; told_to: string | null };
export type NoticeUpdate = { id: string; at: string; by: string; state: NoticeState; body: string | null; ends_at: string | null; record: NoticeRecord | null };

export function listNotices(db: pg.Pool, c: ConsoleCall) {
  return call<{ rows: Notice[] }>(db, `select vendor_console_notices($1, $2) as r`, [c.token, c.ip]);
}
export function readNotice(db: pg.Pool, c: ConsoleCall, id: string | null) {
  return call<{ notice: Notice; updates: NoticeUpdate[] }>(db, `select vendor_console_notice($1, $2, $3) as r`, [c.token, c.ip, id], { object: id });
}

export type NoticeDraft = {
  id: string | null; key: string; version: number | null; kind: string; title: string; body: string; audience: string; clinics: string[]; parts: string[]; startsAt: string | null; endsAt: string | null;
};
export function saveNotice(db: pg.Pool, c: ConsoleCall, n: NoticeDraft) {
  return call<{ id: string; version: number }>(db, `select vendor_console_notice_save($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::uuid[], $11::text[], $12::timestamptz, $13::timestamptz) as r`,
    [c.token, c.ip, n.id, n.key, n.version, n.kind, n.title, n.body, n.audience, n.clinics, n.parts, n.startsAt, n.endsAt], { object: n.id });
}
export function updateNotice(db: pg.Pool, c: ConsoleCall, id: string | null, version: number, state: string, body: string, endsAt: string | null) {
  return call<{ state: NoticeState; version: number }>(db, `select vendor_console_notice_update($1, $2, $3, $4, $5, $6, $7::timestamptz) as r`,
    [c.token, c.ip, id, version, state, body, endsAt], { object: id });
}
export function recordIncident(db: pg.Pool, c: ConsoleCall, id: string | null, version: number, r: { personal: boolean; knownAt: string | null; toldAt: string | null; toldHow: string | null; toldTo: string | null }) {
  return call<{ version: number }>(db, `select vendor_console_notice_incident($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, $8, $9) as r`,
    [c.token, c.ip, id, version, r.personal, r.knownAt, r.toldAt, r.toldHow, r.toldTo], { object: id });
}

export type OpenNotice = { id: string; kind: NoticeKind; title: string; body: string; parts: string[]; state: NoticeState; starts_at: Date; ends_at: Date | null; news: string | null; news_at: Date | null };
/** The clinic side: published, open and meant for the clinic the connection is bound to; at most five, a gangguan first. */
export async function openNotices(db: Pick<pg.ClientBase, "query">): Promise<OpenNotice[]> {
  return (await db.query<OpenNotice>(`select * from platform_notices_open()`)).rows;
}

export type EntryNotice = { id: string; kind: "incident" | "maintenance"; title: string; state: NoticeState; starts_at: Date; ends_at: Date | null };
/** Before the sign-in, for anybody: a gangguan or pemeliharaan for every clinic that touches the app or the sign-in; no text, no part (platform_notices_entry). */
export async function entryNotices(db: Pick<pg.Pool, "query">): Promise<EntryNotice[]> {
  return (await db.query<EntryNotice>(`select * from platform_notices_entry()`)).rows;
}
