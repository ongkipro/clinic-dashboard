// Papan Jadwal (PR-83, FF-1; 0481): one day of a branch in columns, and how many appointments each day of a month has. Every call runs inside
// withTenantContext; the database decides who reads which branch. Reads only. A visit fits where the whole duration lies inside ONE free piece of a
// person and of a room and a device of every kind the service needs (tests/scheduling/board.test.ts compares that with what booking accepts).
import type pg from "pg";
import { CommandError } from "../../../lib/command";
import { refusals } from "../../refusals";

export class BoardError extends CommandError {}
const { call } = refusals(BoardError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT"]));

export type Piece = { from: Date; until: Date };
export type BoardPerson = { id: string; name: string; roles: ("doctor" | "nurse" | "therapist")[]; away: boolean; shifts: Piece[]; breaks: Piece[]; elsewhere: Piece[]; out: Piece[]; free: Piece[] }; // out: recorded as not able to work then (0495)
export type BoardPlace = { id: string; name: string; sort: string; active: boolean; out: Piece[]; free: Piece[] };
export type Board = { open: Piece[]; staff: BoardPerson[]; rooms: BoardPlace[]; devices: BoardPlace[] };

type Raw = { from: string; until: string }[];
const pieces = (x: Raw): Piece[] => x.map((p) => ({ from: new Date(p.from), until: new Date(p.until) }));

export async function scheduleBoard(db: pg.ClientBase, branchId: string, date: string): Promise<Board> {
  const r = (await call(() => db.query(`select schedule_board($1, $2::date) as r`, [branchId, date]))).rows[0].r;
  const place = (x: BoardPlace & { free: unknown }): BoardPlace => ({ ...x, out: pieces(x.out as unknown as Raw), free: pieces(x.free as unknown as Raw) });
  return {
    open: pieces(r.open), rooms: r.rooms.map(place), devices: r.devices.map(place),
    staff: r.staff.map((p: Record<keyof BoardPerson, never>) => ({ ...(p as object), shifts: pieces(p.shifts), breaks: pieces(p.breaks), elsewhere: pieces(p.elsewhere), out: pieces(p.out), free: pieces(p.free) })),
  };
}

export type DayCount = { date: string; count: number; closed: boolean; reason: string | null };
/** At most 62 days. `of`: only the appointments of one person, room or device. */
export async function dayCounts(db: pg.ClientBase, branchId: string, from: string, to: string, of?: { kind: "staff" | "room" | "device"; id: string }): Promise<DayCount[]> {
  return (await call(() => db.query(`select appointments_per_day($1, $2::date, $3::date, $4, $5) as r`, [branchId, from, to, of?.kind ?? null, of?.id ?? null]))).rows[0].r;
}
