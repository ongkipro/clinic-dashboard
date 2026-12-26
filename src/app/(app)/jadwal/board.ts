// Papan Jadwal: the day of a branch as columns (Petugas, Ruang or Alat) with the appointments, what is closed, and the free places as links to Janji
// Baru. Plain functions; the day comes from schedule_board and booking_openings (modules/scheduling/board, booking). Minutes count from midnight at
// the branch.
import type { CalendarRow } from "../../../modules/scheduling/appointments/appointments";
import type { Board, Piece } from "../../../modules/scheduling/board/board";
import type { Openings } from "../../../modules/scheduling/booking/booking";
import { DEVICE_LABEL, ROOM_LABEL } from "../pengaturan/cabang/labels";
import { localDate, time } from "./labels";

export const COLUMNS = { petugas: "Petugas", ruang: "Ruang", alat: "Alat" } as const;
export type ColumnKind = keyof typeof COLUMNS;
export type Span = { from: number; until: number };
export type Column = {
  id: string; name: string; note: string; out: boolean; // out: recorded as not usable for a part of this day (0495)
  alert: boolean; // alert: the note says something that needs a hand
  open: Span[]; // drawn white: planned and not closed. The rest stays grey
  free: (Span & { start: string })[]; // links; start: "10:15"
  notes: (Span & { text: string })[]; // Istirahat, Di cabang lain
  cards: (Span & { a: CalendarRow })[];
};
export type DayBoard = { from: number; until: number; now: number | null; columns: Column[]; off: string[]; away: string[] };

const GONE = ["cancelled", "rescheduled", "no_show"];
const ROLE = { doctor: "Dokter", nurse: "Perawat", therapist: "Terapis" };
export const LINK = 30; // a free place shorter than this is too small to press (4rem an hour, DESIGN.md target size)

/** Minutes from midnight of `day` at the branch; before or after that day it is the edge. */
export function minuteOf(at: Date, day: string, tz: string): number {
  const d = localDate(at, tz);
  if (d !== day) return d < day ? 0 : 1440;
  const [h, m] = time(at, tz).split(/[.:]/).map(Number);
  return h * 60 + m;
}
export const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** The free time of a column in places to press: one per clock hour, a rest shorter than LINK goes with its neighbour. */
export function places(pieces: Span[], since: number): Column["free"] {
  return pieces.flatMap((p) => {
    const out: Column["free"] = [];
    let s = Math.ceil(Math.max(p.from, since) / 15) * 15;
    while (p.until - s >= LINK) {
      let e = Math.min(p.until, Math.floor(s / 60) * 60 + 60);
      if (e - s < LINK) e = Math.min(p.until, e + 60);
      if (p.until - e < LINK) e = p.until;
      out.push({ from: s, until: e, start: clock(s) });
      s = e;
    }
    return out;
  });
}
/** The same for a chosen service: the hours are the starts that can be booked for it. Each place begins at a start. */
export function placesOf(starts: number[], since: number): Column["free"] {
  const out: Column["free"] = [];
  for (const s of [...new Set(starts)].filter((x) => x >= since).sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && s < last.from + LINK) last.until = Math.max(last.until, s + 15);
    else if (last && s === last.until && s % 60 !== 0) last.until = s + 15;
    else out.push({ from: s, until: s + 15, start: clock(s) });
  }
  return out.map((p) => ({ ...p, until: Math.max(p.until, p.from + LINK) }));
}

/** Free places beside the appointments of the column, never under one: what is drawn as a card takes the press, also where the time was given free again
 *  (a late patient is drawn at the hour she gave, her booked hour is free). A card is at least LINK tall, so that much is kept for it. */
export function besides(pieces: Span[], cards: Span[]): Span[] {
  return cards.reduce<Span[]>((left, c) => {
    const until = Math.max(c.until, c.from + LINK);
    return left.flatMap((p) => [{ from: p.from, until: Math.min(p.until, c.from) }, { from: Math.max(p.from, until), until: p.until }].filter((x) => x.from < x.until));
  }, pieces);
}

/** `starts`: what booking_openings gave for a chosen service. `since`: the minute of now on today, 1440 on a day that is over. */
export function dayBoard({ board, rows, kind, day, tz, now, starts, only }: {
  board: Board; rows: CalendarRow[]; kind: ColumnKind; day: string; tz: string; now: Date; starts?: Openings; only?: string;
}): DayBoard {
  const m = (at: Date) => minuteOf(at, day, tz);
  const span = (p: Piece): Span => ({ from: m(p.from), until: m(p.until) });
  const today = localDate(now, tz);
  const since = today < day ? 0 : today > day ? 1440 : m(now);
  const live = rows.filter((a) => !GONE.includes(a.state));
  const cards = (mine: (a: CalendarRow) => boolean): Column["cards"] => live.filter(mine).map((a) => {
    const from = a.expectedAt ?? a.startsAt; // a late patient keeps the place at the hour she gave
    return { a, from: m(from), until: m(new Date(from.getTime() + (a.endsAt.getTime() - a.startsAt.getTime()))) };
  });
  const open = board.open.map(span);
  const within = (p: Span) => open.map((o) => ({ from: Math.max(o.from, p.from), until: Math.min(o.until, p.until) })).filter((x) => x.from < x.until);
  const free = (pieces: Piece[], taken: Column["cards"], mine: (s: Openings["starts"][number]) => boolean): Column["free"] =>
    starts ? placesOf(starts.starts.filter(mine).map((s) => m(s.startsAt)), since).flatMap((p) => besides([p], taken).filter((x) => x.from === p.from).map((x) => ({ ...p, until: x.until })))
      : places(besides(pieces.map(span), taken), since);
  const text = kind === "petugas" ? "Tidak bisa bertugas" : "Tidak bisa dipakai";
  // a card inside such a time needs a hand
  const hit = (out: Span[], mine: Column["cards"]) => mine.some((c) => c.a.state !== "arrived" && c.until > since && out.some((o) => o.from < c.until && c.from < o.until));
  const off: string[] = [];
  const away: string[] = [];
  const columns: Column[] = [];
  if (kind === "petugas") {
    for (const p of board.staff) {
      const mine = cards((a) => a.performerId === p.id);
      if (only ? p.id !== only : mine.length === 0 && (p.shifts.length === 0 || p.away)) {
        if (!only) (p.away ? away : off).push(p.name);
        continue;
      }
      const out = p.out.map(span);
      columns.push({
        id: p.id, name: p.name, out: out.length > 0, note: hit(out, mine) ? "Janji perlu diurus" : p.away ? "Tidak hadir" : p.shifts.length === 0 ? "Tidak dijadwalkan" : p.roles.map((r) => ROLE[r]).join(", "), alert: hit(out, mine) || mine.length > 0 && (p.away || p.shifts.length === 0),
        open: p.away ? [] : p.shifts.map(span).flatMap(within), free: free(p.free, mine, (s) => s.staff.includes(p.id)), cards: mine,
        notes: p.away ? [] : [...p.breaks.map((b) => ({ ...span(b), text: "Istirahat" })), ...p.elsewhere.map((b) => ({ ...span(b), text: "Di cabang lain" })), ...out.map((b) => ({ ...b, text }))],
      });
    }
    // somebody who does not work here any more and still has appointments
    const known = new Set(board.staff.map((p) => p.id));
    for (const id of new Set(live.map((a) => a.performerId))) {
      if (known.has(id) || (only && id !== only)) continue;
      const mine = cards((a) => a.performerId === id);
      columns.push({ id, name: mine[0].a.performerName, out: false, note: "Petugas perlu diganti", alert: true, open: [], free: [], notes: [], cards: mine });
    }
    // who works first, then doctors, nurses, therapists; the names stay in order
    const rank = (c: Column) => (c.open.length > 0 ? 0 : 10) + Math.max(0, Object.values(ROLE).findIndex((r) => c.note.startsWith(r)));
    columns.sort((x, y) => rank(x) - rank(y));
  } else {
    const list = kind === "ruang" ? board.rooms : board.devices;
    for (const p of list) {
      const mine = cards((a) => (kind === "ruang" ? a.rooms : a.devices).some((x) => x.id === p.id));
      if (only ? p.id !== only : mine.length === 0 && (!p.active || p.sort === "pharmacy")) continue;
      const out = p.out.map(span);
      columns.push({
        id: p.id, name: p.name, out: out.length > 0, note: hit(out, mine) ? "Janji perlu diurus" : p.active ? (kind === "ruang" ? ROOM_LABEL : DEVICE_LABEL)[p.sort] ?? "" : "Tidak dipakai", alert: hit(out, mine) || !p.active && mine.length > 0, open: p.active ? open : [],
        free: free(p.free, mine, (s) => Object.values(kind === "ruang" ? s.rooms : s.devices).some((ids) => ids.includes(p.id))), notes: p.active ? out.map((b) => ({ ...b, text })) : [], cards: mine,
      });
    }
  }
  const edges = [...open, ...columns.flatMap((c) => c.cards)];
  const from = edges.length ? Math.floor(Math.min(...edges.map((x) => x.from)) / 60) * 60 : 480;
  const until = edges.length ? Math.ceil(Math.max(...edges.map((x) => x.until)) / 60) * 60 : 1200;
  for (const c of columns) c.free = c.free.map((x) => ({ ...x, until: Math.min(x.until, until) }));
  return { from, until, now: today === day && since >= from && since < until ? since : null, columns, off, away };
}
