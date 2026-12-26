// Kehadiran (PR-48, 0480): Datang and Pulang on the clock of the server; the place is proved by the code of a paired screen of the branch, new every
// minute. Every staff call runs inside withTenantContext and writes go through runCommand with the caller's key. The screen's own feed runs outside
// any tenant context with the token's hash and carries the branch, its clock and the code only.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { CommandError, type Json } from "../../lib/command";
import { hashToken } from "../org/staff/staff";
import { refusals } from "../refusals";
import type { AttendanceRow, Entry, Status } from "./days";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]);

export class AttendanceError extends CommandError {}
const { call, command } = refusals(AttendanceError, KNOWN);

type Raw = Record<string, unknown>;
const at = (v: unknown) => (v ? new Date(v as string) : null);
const entry = (e: Raw): Entry => ({
  came: at(e.came), left: at(e.left), by: (e.by as string | null) ?? null, as: (e.as as string | null) ?? null, reason: (e.reason as string | null) ?? null,
  corrected: e.corrected as boolean, at: new Date(e.at as string),
});
const row = (r: Raw): AttendanceRow => ({
  branchId: r.branch_id as string, branch: r.branch as string, timezone: r.timezone as string, staffId: r.staff_id as string, staff: r.staff as string, roles: r.roles as string[],
  date: r.date as string, starts: at(r.starts), ends: at(r.ends), came: at(r.came), left: at(r.left), leave: (r.leave as string | null) ?? null, status: r.status as Status,
  late: r.late as number, early: r.early as number, tolerance: r.tolerance as number, open: r.open as boolean, forgot: r.forgot as boolean, corrected: r.corrected as boolean,
  stays: (r.stays as Raw[]).map((s) => ({ id: s.id as string, entries: (s.entries as Raw[]).map(entry) })),
});

export type AttendanceList = {
  branchId: string; branch: string; timezone: string; today: string; me: string; tolerance: number;
  since: string | null; // the day of the first screen: earlier shifts are not counted, nobody could record
  screens: { id: string; label: string; createdAt: Date }[]; rows: AttendanceRow[];
};
/** One branch, at most 62 days: Owner, Admin Pusat, finance, and the manager of the branch. */
export async function attendanceList(db: pg.ClientBase, branchId: string, from: string, to: string, staffId: string | null = null): Promise<AttendanceList> {
  const r = (await call(() => db.query(`select attendance_list($1, $2, $3, $4) as r`, [branchId, from, to, staffId]))).rows[0].r as Raw;
  return {
    branchId: r.branch_id as string, branch: r.branch as string, timezone: r.timezone as string, today: r.today as string, me: r.me as string, tolerance: r.tolerance as number,
    since: (r.since as string | null) ?? null, screens: (r.screens as Raw[]).map((s) => ({ id: s.id as string, label: s.label as string, createdAt: new Date(s.created_at as string) })),
    rows: (r.rows as Raw[]).map(row),
  };
}

export type LastStay = { id: string; branch: string; timezone: string; date: string; came: Date; left: Date | null; ends: Date | null };
export type MyAttendance = { now: Date; screens: number; last: LastStay | null; rows: AttendanceRow[] };
/** The caller's own rows, never anybody else's. `last`: the stay a Pulang belongs to now. */
export async function myAttendance(db: pg.ClientBase, from: string, to: string): Promise<MyAttendance> {
  const r = (await call(() => db.query(`select attendance_mine($1, $2) as r`, [from, to]))).rows[0].r as Raw;
  const l = r.last as Raw | null;
  return {
    now: new Date(r.now as string), screens: Number(r.screens),
    last: l && { id: l.id as string, branch: l.branch as string, timezone: l.timezone as string, date: l.date as string, came: new Date(l.came as string), left: at(l.left), ends: at(l.ends) },
    rows: (r.rows as Raw[]).map(row),
  };
}

export type Mark = { ok: true; id: string; kind: "in" | "out"; branch: string; timezone: string; at: Date } | { ok: false; reason: "attendance_code" | "attendance_codes" };
/** Datang ("in") or Pulang ("out"). A wrong code is an answer, not an error: its row in the audit log stays, and the form needs a new key for the next code. */
export async function markAttendance(db: pg.ClientBase, key: string, kind: "in" | "out", code: string): Promise<Mark> {
  const r = (await command<{ [k: string]: Json }>(db, "attendance.mark", key, { kind, code }, `select attendance_mark($1, $2) as r`, [kind, code])).result as Raw;
  return r.ok ? { ok: true, id: r.id as string, kind: r.kind as "in" | "out", branch: r.branch as string, timezone: r.timezone as string, at: new Date(r.at as string) } : { ok: false, reason: r.reason as "attendance_code" };
}

/** What a manager says about a stay (`id`) or about a day without one. Hours are "HH:MM" on the clock of the branch; no `came`: not there. */
export type Correction = { id: string | null; branchId: string; staffId: string; date: string; came: string | null; left: string | null; reason: string };
export async function correctAttendance(db: pg.ClientBase, key: string, c: Correction) {
  const out = await command<string>(db, "attendance.correct", key, { attendance: c.id, branch: c.branchId, staff: c.staffId, date: c.date, came: c.came, left: c.left, reason: c.reason },
    `select attendance_correct($1, $2, $3, $4, $5, $6, $7) as r`, [c.id, c.branchId, c.staffId, c.date, c.came, c.left, c.reason]);
  return { id: out.result as string, replayed: out.replayed };
}

/** Pasangkan Layar: the token is made here and never stored (only its hash); a replay cannot show it again. */
export async function pairScreen(db: pg.ClientBase, key: string, branchId: string, label: string) {
  const token = randomBytes(32).toString("base64url");
  const out = await command<string>(db, "attendance.screen_pair", key, { branch: branchId, label }, `select attendance_screen_pair($1, $2, $3) as r`, [branchId, label, hashToken(token)]);
  return { id: out.result as string, token: out.replayed ? null : token, replayed: out.replayed };
}
export const revokeScreen = (db: pg.ClientBase, key: string, screenId: string) =>
  command<null>(db, "attendance.screen_revoke", key, { screen: screenId }, `select attendance_screen_revoke($1) as r`, [screenId]);

export type ScreenFeed = { branch: string; timezone: string; code: string; now: number; until: number };
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** The code of this minute, on the pool's own connection: null for a bad, unknown or revoked link. */
export async function screenFeed(app: pg.Pool, token: string): Promise<ScreenFeed | null> {
  if (!TOKEN.test(token)) return null;
  const r = (await app.query(`select attendance_screen_feed($1) as r`, [hashToken(token)])).rows[0].r as Raw | null;
  return r && { branch: r.branch as string, timezone: r.timezone as string, code: r.code as string, now: Number(r.now), until: Number(r.until) };
}
