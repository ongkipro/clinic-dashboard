// Papan and Bulan of Jadwal (PR-83, FF-1) without a database: the model (columns, free places to press, the present time) and what is drawn: every
// free place is a link that fills Janji Baru, an appointment a link to its page, and a role that does not book gets no free places.
// What the free time itself is: tests/scheduling/board.test.ts.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
const { besides, clock, dayBoard, minuteOf, places, placesOf } = await import("../../src/app/(app)/jadwal/board");
const { kindOf, Papan } = await import("../../src/app/(app)/jadwal/board-view");
const { Month } = await import("../../src/app/(app)/jadwal/month-view");

const TZ = "Asia/Jakarta";
const DAY = "2027-01-04";
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00+07:00`);
const piece = (a: string, b: string) => ({ from: at(a), until: at(b) });
const span = (a: number, b: number) => ({ from: a, until: b });
const person = (id: string, name: string, more: object = {}) => ({ id, name, roles: ["therapist" as const], away: false, shifts: [piece("08:00", "17:00")], breaks: [], elsewhere: [], out: [], free: [piece("08:00", "17:00")], ...more });
const row = (id: string, performer: string, from: string, until: string, more: object = {}) => ({
  id, performerId: performer, performerName: `Nama ${performer}`, startsAt: at(from), endsAt: at(until), expectedAt: null, state: "booked", patientName: `Pasien ${id}`, serviceName: "Facial Glow", rooms: [{ id: "r1", name: "Ruang 1" }], devices: [], unstaffed: false, ...more,
}) as never;
const board = (staff: object[], more: object = {}) => ({
  open: [piece("08:00", "21:00")], staff, rooms: [{ id: "r1", name: "Ruang 1", sort: "treatment", active: true, out: [], free: [piece("08:00", "21:00")] }, { id: "r2", name: "Gudang Obat", sort: "pharmacy", active: true, out: [], free: [] }],
  devices: [{ id: "d1", name: "Laser 1", sort: "laser", active: true, out: [], free: [piece("08:00", "10:00")] }], ...more,
}) as never;
const make = (b: never, rows: never[] = [], more: object = {}) => dayBoard({ board: b, rows, kind: "petugas", day: DAY, tz: TZ, now: at("06:00"), ...more });

describe("free places", () => {
  it("gives one place per clock hour; a rest too short to press goes with its neighbour", () => {
    expect(places([span(480, 600)], 0)).toEqual([{ from: 480, until: 540, start: "08:00" }, { from: 540, until: 600, start: "09:00" }]);
    // 09.45 to 11.10: the first quarter joins the next hour, the last ten minutes stay with it
    expect(places([span(585, 670)], 0)).toEqual([{ from: 585, until: 670, start: "09:45" }]);
    expect(places([span(600, 620)], 0)).toEqual([]); // 20 minutes: free, not pressable
  });
  it("offers nothing before the present quarter", () => {
    expect(places([span(480, 600)], 547)).toEqual([{ from: 555, until: 600, start: "09:15" }]);
    expect(places([span(480, 600)], 1440)).toEqual([]);
  });
  it("for a chosen service every place begins at a time that can be booked", () => {
    const starts = [480, 495, 510, 525, 540, 555, 660];
    const out = placesOf(starts, 0);
    expect(out.map((x) => x.start)).toEqual(["08:00", "09:00", "11:00"]);
    expect(out.every((x) => starts.includes(x.from) && x.until - x.from >= 30)).toBe(true);
    expect(placesOf(starts, 500).map((x) => x.start)).toEqual(["08:30", "09:00", "11:00"]);
  });
  it("no free place lies under an appointment, also where the reader gave its hour free again", () => {
    expect(besides([span(480, 720)], [span(540, 605)])).toEqual([span(480, 540), span(605, 720)]);
    expect(besides([span(480, 720)], [span(540, 550)])).toEqual([span(480, 540), span(570, 720)]); // a short card is drawn 30 minutes tall
    // Harian 18.15 to 19.20 has come, the reader gives 18.00 to 21.00: a press on her card must open her, not Janji Baru
    const b = make(board([person("s1", "Wulan", { shifts: [piece("08:00", "21:00")], free: [piece("18:00", "21:00")] })]), [row("a1", "s1", "18:15", "19:20", { state: "arrived" })]);
    expect(b.columns[0].free.map((f) => f.start)).toEqual(["19:30", "20:00"]);
    for (const x of b.columns[0].free) for (const c of b.columns[0].cards) expect(x.until <= c.from || x.from >= c.until).toBe(true);
    // with a service chosen: a start under the card is no place, a place before it ends where the card begins
    const start = (t: string) => ({ startsAt: at(t), staff: ["s1"], rooms: {}, devices: {} });
    const c = make(board([person("s1", "Wulan")]), [row("a1", "s1", "10:00", "11:00")], { starts: { starts: [start("09:45"), start("10:30"), start("11:00")] } });
    expect(c.columns[0].free.map((f) => [f.start, f.until])).toEqual([["09:45", 600], ["11:00", 690]]);
  });
  it("counts minutes from midnight at the branch, cut at the day", () => {
    expect(minuteOf(at("10:15"), DAY, TZ)).toBe(615);
    expect(minuteOf(at("10:15", "2027-01-03"), DAY, TZ)).toBe(0);
    expect(minuteOf(at("10:15", "2027-01-05"), DAY, TZ)).toBe(1440);
    expect(clock(615)).toBe("10:15");
  });
});

describe("the day in columns", () => {
  it("shows who works or has an appointment, says who is away and who is not planned, and never why", () => {
    const b = make(board([
      person("s1", "Wulan"), person("s2", "Dokter Ayu", { roles: ["doctor"] }),
      person("s3", "Rini", { away: true, free: [] }), person("s4", "Tari", { shifts: [], free: [] }), person("s5", "Nia", { away: true, free: [] }),
    ]), [row("a1", "s3", "10:00", "11:00"), row("a2", "s1", "09:00", "10:00", { state: "cancelled" })]);
    expect(b.columns.map((c) => [c.name, c.note, c.alert])).toEqual([["Dokter Ayu", "Dokter", false], ["Wulan", "Terapis", false], ["Rini", "Tidak hadir", true]]);
    expect(b.away).toEqual(["Nia"]);
    expect(b.off).toEqual(["Tari"]);
    expect(b.columns[1].cards).toEqual([]); // a cancelled appointment holds no place
    expect(b.columns[2].open).toEqual([]); // away: nothing white
    expect(b.columns[2].cards.map((x) => [x.from, x.until])).toEqual([[600, 660]]);
  });
  it("keeps the appointments of somebody who left in a column that asks for another person", () => {
    const b = make(board([person("s1", "Wulan")]), [row("a1", "gone", "10:00", "11:00")]);
    expect(b.columns.at(-1)).toMatchObject({ id: "gone", name: "Nama gone", note: "Petugas perlu diganti", alert: true, open: [], free: [] });
  });
  it("draws a late patient at the hour she gave, and the clock only on the day itself", () => {
    const rows = [row("a1", "s1", "10:00", "11:00", { expectedAt: at("10:30") })];
    const b = make(board([person("s1", "Wulan")]), rows, { now: at("10:07") });
    expect(b.columns[0].cards[0]).toMatchObject({ from: 630, until: 690 });
    expect(b.now).toBe(607);
    expect(make(board([person("s1", "Wulan")]), rows).now).toBeNull(); // 06.00, before the opening: no line
    expect(make(board([person("s1", "Wulan")]), rows, { now: at("10:07", "2027-01-05") }).now).toBeNull();
  });
  it("Ruang leaves the medicine room out, Alat has its own free time", () => {
    const rows = [row("a1", "s1", "10:00", "11:00")];
    const rooms = make(board([person("s1", "Wulan")]), rows, { kind: "ruang" });
    expect(rooms.columns.map((c) => [c.name, c.cards.length])).toEqual([["Ruang 1", 1]]);
    const devices = make(board([person("s1", "Wulan")]), rows, { kind: "alat" });
    expect(devices.columns.map((c) => [c.name, c.free.map((x) => x.start)])).toEqual([["Laser 1", ["08:00", "09:00"]]]);
  });
  it("with a service, only its starts are places, in the column of whom or what is free then", () => {
    const starts = { starts: [{ startsAt: at("09:00"), endsAt: at("10:00"), staff: ["s1"], rooms: { treatment: ["r1"] }, devices: {} }, { startsAt: at("13:00"), endsAt: at("14:00"), staff: ["s1", "s2"], rooms: { treatment: ["r1"] }, devices: {} }], staff: {}, rooms: {}, devices: {} } as never;
    const b = make(board([person("s1", "Wulan"), person("s2", "Rini")]), [], { starts });
    expect(b.columns.map((c) => [c.name, c.free.map((x) => x.start)])).toEqual([["Wulan", ["09:00", "13:00"]], ["Rini", ["13:00"]]]);
    expect(make(board([]), [], { starts, kind: "ruang" }).columns[0].free.map((x) => x.start)).toEqual(["09:00", "13:00"]);
  });
  it("an unknown column falls back to Petugas", () => {
    expect([kindOf("alat"), kindOf("toString"), kindOf(undefined)]).toEqual(["alat", "petugas", "petugas"]);
  });
});

describe("what is drawn", () => {
  const b = make(board([person("s1", "Wulan", { breaks: [piece("12:00", "13:00")], free: [piece("08:00", "10:00"), piece("11:00", "12:00")] }), person("s3", "Rini", { away: true, free: [] })]), [row("a1", "s1", "10:00", "11:00")], { now: at("08:20") });
  const draw = (book?: (c: { id: string }, start: string) => string) => renderToStaticMarkup(h(Papan, { b, kind: "petugas", tz: TZ, nowMs: at("08:20").getTime(), label: "Papan petugas", book }));
  it("a free place is a link with person and hour, an appointment a link to its page with its state in words", () => {
    const html = draw((c, start) => `/jadwal/baru?dokter=${c.id}&jam=${start}`);
    expect([...html.matchAll(/href="\/jadwal\/baru\?dokter=s1&amp;jam=([\d:]+)"/g)].map((x) => x[1])).toEqual(["08:30", "09:00", "11:00"]);
    expect(html).toContain("Buat janji Wulan jam ");
    expect(html).toMatch(/<a title="10\.00–11\.00 Pasien a1, Facial Glow, Terjadwal"[^>]*href="\/jadwal\/a1"/);
    expect(html).toContain("Istirahat");
    expect(html).toContain("Tidak hadir: Rini.");
    expect(html).toContain(">WIB<");
    // the axis says 09.00 already: on the place it waits for the pointer or the keyboard; 08.30 stands nowhere else and stays
    const hour = (t: string) => new RegExp(`<span class="([^"]*)">${t}</span><svg`).exec(html)![1];
    expect(hour("09\\.00")).toContain("pointer-fine:opacity-0 group-hover/free:opacity-100 group-focus-visible/free:opacity-100");
    expect(hour("08\\.30")).not.toContain("opacity-0");
  });
  it("a role that does not book sees the day and no free place to press", () => {
    const html = draw();
    expect(html).not.toContain("/jadwal/baru");
    expect(html).toContain('href="/jadwal/a1"');
  });
  it("Bulan: the number per day, a closed day with its reason, every day opens", () => {
    const days = ["2026-12-28", "2027-01-04", "2027-01-05"].map((date, i) => ({ date, count: [3, 0, 12][i], closed: i === 1, reason: i === 1 ? "Renovasi" : null }));
    const html = renderToStaticMarkup(h(Month, { days, month: "2027-01", today: "2027-01-05", href: (d: string) => `/jadwal?tanggal=${d}` }));
    expect(html.match(/href="\/jadwal\?tanggal=/g)).toHaveLength(3);
    expect(html).toContain("Renovasi");
    expect(html).toMatch(/aria-current="date"[^>]*>[\s\S]*Selasa, 5 Jan 2027[\s\S]*12<span/);
    expect(html).not.toMatch(/>0<span/); // a closed day without appointments shows no zero
  });
});
