// Pasien berikutnya for several nurses (0674), and the words of the room around it: the next patient, the board of one visit, a drip, a room in use, a device that
// fails and the way back from Laporkan Alat Bermasalah. No database.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomVisit } from "../../src/modules/treatment/treatment";

const io = vi.hoisted(() => ({ soon: null as unknown, use: null as unknown, outcome: null as string | null, list: null as unknown }));
// The finish form as it stands after a press on one outcome: open, and its first empty state is that outcome.
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  const useState = ((first: unknown) => { if (io.outcome === null || (first !== "" && first !== false)) return r.useState(first); if (first === false) return r.useState(true); const x = io.outcome; io.outcome = null; return r.useState(x); }) as typeof r.useState;
  return { ...r, useState, default: { ...r, useState } };
});
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect: (u: string) => { throw new Error(`redirect ${u}`); }, notFound: () => { throw new Error("404"); } }));
vi.mock("../../src/app/(app)/ruang/actions", () => ({ finishAction: async () => ({}), startAction: async () => ({}), timerAction: async () => ({}), extraAction: async () => ({}), cancelRequestAction: async () => ({}) }));
vi.mock("../../src/app/(app)/ruang/take-actions", () => ({ takeAction: async () => ({}), handAction: async () => ({}), moveAction: async () => ({}) }));
vi.mock("../../src/app/(app)/ruang/room-time-actions", () => ({ helperAction: async () => ({}), targetAction: async () => ({}), waitAction: async () => ({}) }));
vi.mock("../../src/app/(app)/ruang/data", () => ({ loadList: async () => io.list }));
vi.mock("../../src/app/(app)/ruang/running-board", () => ({ RunningBoard: async () => null }));
vi.mock("../../src/app/(app)/ruang/notes-due", () => ({ NotesDue: async () => null }));
vi.mock("../../src/app/(app)/cek-online/today", () => ({ ChecksToday: () => null }));
vi.mock("../../src/app/(app)/active-zone", () => ({ activeZone: async () => "Asia/Jakarta" }));
vi.mock("../../src/app/(app)/ruang/own-figures", async (orig) => ({ ...await orig<object>(), loadOwn: async () => null }));
vi.mock("../../src/app/(app)/ruang/own", () => ({ own: async () => null }));
vi.mock("../../src/app/(app)/pemeriksaan/own-read", () => ({ ownRead: async (reader: string) => (reader === "rooms-in-use" ? io.use : io.soon) }));
vi.mock("../../src/app/(app)/logbook/alat/data", () => ({ REPORTERS: new Set(["nurse"]), loadDevices: async () => ({ kind: "ok", ctx: { t: "t", r: "nurse", b: "b" }, branch: { id: "b", name: "Cabang" }, d: { devices: [{ id: "alat-1", label: "Laser 1", active: true }] } }) }));
vi.mock("../../src/app/(app)/logbook/alat/forms", () => ({ ReportForm: (p: { back: string; device?: string }) => `kembali ${p.back} alat ${p.device ?? "-"}` }));

const { nextPatient, roomOrder, stillMine } = await import("../../src/app/(app)/ruang/order");
const { OwnFiguresRow } = await import("../../src/app/(app)/ruang/own-figures");
const { RunningNow } = await import("../../src/app/(app)/ruang/running");
const { TakeForm } = await import("../../src/app/(app)/ruang/take-forms");
const { FinishForm } = await import("../../src/app/(app)/ruang/forms");
const { dripLine, OTHER_DEVICE } = await import("../../src/app/(app)/ruang/labels");
const { RoomSoon } = await import("../../src/app/(app)/antrean/room-soon");
const { reportDevice } = await import("../../src/app/(app)/logbook/alat/link");
const { default: LaporPage } = await import("../../src/app/(app)/logbook/alat/lapor/page");

const { default: RuangPage } = await import("../../src/app/(app)/ruang/page");

const ctx = { t: "t", r: "nurse", b: "b" } as never;
const words = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const held = (id: string, me = false) => ({ id, name: id, since: "2026-12-30T03:21:00Z", note: null, me });
const item = (id: string, o: object = {}) => ({ plan_item_id: id, name: id, stage: 1, execution: null, may: true, ...o });
const visit = (id: string, at: string, o: object = {}) => ({ visit_id: id, patient_name: `Ibu ${id}`, patient_mrn: "RM", checked_in_at: `2026-12-30T${at}:00Z`, closed: false, blocker: null, steps: {}, room: null, taken_by: null, mine: false, items: [item("peeling")], holder: null, booked: null, last_finished_at: null, ...o }) as unknown as RoomVisit;
const ready = (...v: RoomVisit[]) => new Map(v.map((x) => [x.visit_id, [] as string[]]));

describe("pasien berikutnya", () => {
  it("two nurses after one Ambil get two names", () => {
    const [a, b] = [visit("Ani", "01:00"), visit("Lina", "01:10")];
    expect(nextPatient([a, b], ready(a, b))?.visit_id).toBe("Ani");
    const rina = [{ ...a, holder: held("Rina", true), mine: true }, b], dewi = [{ ...a, holder: held("Rina") }, b];
    expect(nextPatient(rina, ready(a, b))?.visit_id).toBe("Ani");
    expect(nextPatient(dewi, ready(a, b))?.visit_id).toBe("Lina");
  });
  it("the own ones first, then free ones, then free ones booked with a colleague; a colleague's never", () => {
    const own = visit("sendiri", "03:00", { mine: true }), free = visit("bebas", "02:00"), booked = visit("janji", "01:00", { booked: { id: "s", name: "Sari" } }), hers = visit("rekan", "00:30", { holder: held("Dewi"), mine: true });
    const all = [hers, booked, free, own], w = ready(...all);
    expect(nextPatient(all, w)?.visit_id).toBe("sendiri");
    expect(nextPatient([hers, booked, free], w)?.visit_id).toBe("bebas");
    expect(nextPatient([hers, booked], w)?.visit_id).toBe("janji");
    expect(nextPatient([hers], w)).toBeNull();
  });
  it("the doctor a visit was given to holds nobody back: ready comes before a free one who waits; for that doctor she is still the first", () => {
    const given = visit("diserahkan", "02:00", { booked: { id: "sari", name: "Sari", assigned: true } }), free = visit("bebas", "01:00");
    const w = new Map([["diserahkan", []], ["bebas", ["payment_unpaid"]]]);
    expect(nextPatient([free, given], w)?.visit_id).toBe("diserahkan");
    expect(nextPatient([free, { ...given, booked: { id: "sari", name: "Sari" } }], w)?.visit_id).toBe("bebas"); // an appointment does hold her back
    expect(nextPatient([free, { ...given, mine: true }], ready(free, given))?.visit_id).toBe("diserahkan"); // both ready, the free one came earlier
  });
  it("only what this person may do, and nobody who refused the rest", () => {
    const no = visit("laser", "01:00", { items: [item("laser", { may: false })] }), part = visit("dua", "02:00", { items: [item("laser", { may: false }), item("facial")] });
    expect(nextPatient([no], ready(no))).toBeNull();
    expect(nextPatient([no, part], ready(no, part))?.visit_id).toBe("dua");
    expect(nextPatient([part], new Map([["dua", ["consent_refused"]]]))).toBeNull();
  });
  it("between two treatments she waits from the end of the first; ready before who still waits", () => {
    const between = visit("lanjut", "00:10", { items: [item("facial", { execution: { state: "finished" } }), item("peeling")], last_finished_at: "2026-12-30T02:30:00Z" }), early = visit("pagi", "02:00");
    expect(roomOrder([between, early], ready(between, early)).map((v) => v.visit_id)).toEqual(["pagi", "lanjut"]);
    expect(nextPatient([between, early], new Map([["lanjut", []], ["pagi", ["payment_unpaid"]]]))?.visit_id).toBe("lanjut");
  });
  it("an answer without the new fields: as before", () => {
    const old = (id: string, at: string) => ({ visit_id: id, checked_in_at: `2026-12-30T${at}:00Z`, closed: false, blocker: null, items: [{ plan_item_id: "i", name: "Facial", stage: 1, execution: null }] }) as unknown as RoomVisit;
    expect(nextPatient([old("b", "02:00"), old("a", "01:00")], ready(old("a", "01:00"), old("b", "02:00")))?.visit_id).toBe("a");
  });
  it("counts what somebody still has at the end of the shift, not what is done", () => {
    const done = visit("selesai", "01:00", { holder: held("a", true), items: [item("facial", { execution: { state: "finished" } })] });
    const all = [done, visit("x", "01:00", { holder: held("a", true) }), visit("y", "01:00", { holder: held("b") }), visit("z", "01:00", { holder: held("a", true), closed: true })];
    expect(stillMine(all, ready(...all))).toBe(1);
  });
  it("the card says what goes on, whose appointment it is and why nobody is left", () => {
    const card = (visits: RoomVisit[]) => words(renderToStaticMarkup(createElement(OwnFiguresRow, { own: {}, visits, waits: ready(...visits), tz: "Asia/Jakarta" })));
    expect(card([visit("Ani", "01:00", { items: [item("facial", { execution: { state: "finished" } }), item("peeling")], last_finished_at: "2026-12-30T02:30:00Z" })])).toContain("Lanjutan: peeling");
    expect(card([visit("Ani", "01:00", { booked: { id: "s", name: "Sari" } })])).toContain("Janji dengan Sari");
    expect(card([visit("Ani", "01:00", { holder: held("Dewi") })])).toMatch(/Tidak ada .*Semua pasien sudah ada petugasnya\./);
    expect(card([visit("Ani", "01:00", { items: [item("laser", { may: false })] })])).toContain("Pasien yang menunggu perlu petugas lain.");
    expect(card([])).toContain("Tidak ada pasien yang menunggu tindakan.");
  });
});

describe("the page Ruang Tindakan", () => {
  const page = async (visits: RoomVisit[], o: { list?: object; tampil?: string; ctx?: unknown } = {}) => {
    io.list = { kind: "ok", ctx: "ctx" in o ? o.ctx : ctx, waits: ready(...visits), allergies: new Map(), additions: new Set(), list: { now: "2026-12-30T08:35:00Z", today: "2026-12-30", branch_name: "Cabang", me: "rina", shift_end: null, visits, ...o.list } };
    const s = (RuangPage as (p: object) => { props: { children: { props: { children: { type: (p: object) => Promise<React.ReactElement>; props: object } } }[] } })({ searchParams: Promise.resolve({ tampil: o.tampil }) }).props.children[0].props.children;
    return words(renderToStaticMarkup(await s.type(s.props)));
  };
  it("one offer a row: free, own, a colleague's, booked with a colleague; none where nothing is left to start", async () => {
    expect(await page([visit("Ani", "01:00")])).toMatch(/Ambil(?! Alih)/);
    const own = await page([visit("Ani", "01:00", { holder: held("Rina", true), taken_by: "Rina", mine: true })]);
    expect(own).toContain("Anda, 10.21"); expect(own).toContain("Lepas");
    const hers = await page([visit("Ani", "01:00", { holder: held("Dewi"), taken_by: "Dewi" })]);
    expect(hers).toContain("petugas Dewi, 10.21"); expect(hers).toContain("Ambil Alih");
    expect(await page([visit("Ani", "01:00", { booked: { id: "sari", name: "Sari" } })])).toContain("Janji dengan Sari");
    expect(await page([visit("Ani", "01:00", { booked: { id: "rina", name: "Rina" }, mine: true })])).not.toContain("Janji dengan");
    const given = await page([visit("Ani", "01:00", { booked: { id: "sari", name: "Sari", assigned: true } })]); // the visit was given to another doctor (0676): she has no appointment with her
    expect(given).toContain("Dokter: Sari");
    expect(given).not.toContain("Janji dengan");
    expect(await page([visit("Ani", "01:00", { items: [item("facial", { execution: { state: "started", stage: "procedure" } })] })])).not.toMatch(/Ambil|Lepas/);
    expect(await page([visit("Ani", "01:00")], { ctx: undefined })).not.toMatch(/Ambil/);
  });
  it("half an hour before the end of the own shift it counts who is still hers; without a shift never", async () => {
    const mine = [visit("Ani", "01:00", { holder: held("Rina", true), mine: true }), visit("Lina", "01:10")];
    expect(await page(mine, { list: { shift_end: "2026-12-30T09:00:00Z" } })).toContain("Masih Anda jaga: 1 pasien. Serahkan ke rekan sebelum pulang. Lihat Tugas saya");
    expect(await page(mine, { list: { shift_end: "2026-12-30T09:06:00Z" } })).not.toContain("Masih Anda jaga");
    expect(await page(mine)).not.toContain("Masih Anda jaga");
    expect(await page([mine[1]], { list: { shift_end: "2026-12-30T09:00:00Z" } })).not.toContain("Masih Anda jaga");
  });
  it("Tugas saya without a patient says what to press", async () => {
    expect(await page([visit("Ani", "01:00")], { tampil: "saya" })).toContain("Belum ada pasien untuk Anda hari ini. Tekan Ambil pada pasien di Semua pasien.");
  });
});

describe("the words of the room", () => {
  it("one button a row: Ambil, Lepas, or Ambil Alih that posts who was seen", () => {
    const form = (what: "take" | "over" | "release", seen?: string) => renderToStaticMarkup(createElement(TakeForm, { ctx, visit: "v", name: "Ibu Ani", what, seen, ask: "?" }));
    expect([words(form("take")), words(form("release")), words(form("over", "dewi"))]).toEqual(["Ambil", "Lepas", "Ambil Alih"]);
    expect(form("over", "dewi")).toMatch(/name="seen" value="dewi"/);
  });
  const run = (o: object) => ({ execution_id: "e", visit_id: "v", plan_item_id: "p", patient_name: "Ibu Ani", treatment: "Infus", state: "started", stage: "procedure", stage_started_at: "2026-12-30T06:00:00Z", paused_at: null, room: "Tindakan 4", room_id: "r4", performer: "dr. Bima",
    assistant_id: null, assistant: null, minutes: 60, usual: null, may_assist: false, waits_doctor: null, holder_id: "rina", holder: "Rina", holder_since: "2026-12-30T08:10:00Z", holder_note: "Cek nadi", holder_note_by: "Dewi", due_at: "2026-12-30T07:40:00Z", infusion_started_at: "2026-12-30T06:40:00Z", last_observed_at: "2026-12-30T06:40:00Z", ...o });
  const board = (me: string, o: object = {}) => words(renderToStaticMarkup(createElement(RunningNow, { ctx, me, live: { now: "2026-12-30T07:00:00Z", running: [run(o)] } as never,
    view: { now: "2026-12-30T07:00:00Z", rooms: [{ id: "r2", name: "Tindakan 2" }, { id: "r4", name: "Tindakan 4" }], assistants: [{ staff_id: "rina", name: "Rina" }, { staff_id: "dewi", name: "Dewi" }], items: [{ plan_item_id: "p", name: "Infus", execution: { id: "e", state: "started", stage: "procedure", room_id: "r2", stage_started_at: "2026-12-30T06:00:00Z", paused_at: null, performer_staff_id: "bima" } }] } as never })));
  it("the room where she is now, who has her, the message and the drip; only who has her hands her over", () => {
    const mine = board("rina");
    for (const x of ["Tindakan 4 · Infus", "Dijaga: Anda", "Pesan dari Dewi: Cek nadi", "Infus sejak 13.40", "selesai sekitar 14.40", "Belum dipantau", "Ubah Waktu", "Pindah Ruang", "Serahkan ke Rekan"]) expect(mine).toContain(x);
    expect(mine).not.toMatch(/Sisa|Lewat/); // no colour and no alarm of a stage for a drip
    expect(board("dewi")).toContain("Dijaga: Rina");
    expect(board("dewi")).not.toContain("Serahkan ke Rekan");
    expect(board("rina", { infusion_started_at: null, due_at: null, last_observed_at: null, minutes: null })).not.toMatch(/Infus sejak|Pasang Waktu/);
  });
  it("a drip that was looked at says when", () => {
    expect(dripLine({ infusion_started_at: "2026-12-30T06:40:00Z", due_at: null, last_observed_at: "2026-12-30T07:05:00Z" }, "Asia/Jakarta")).toBe("Infus sejak 13.40 · Terakhir dipantau 14.05");
    expect(dripLine({ infusion_started_at: null, due_at: null, last_observed_at: null }, "Asia/Jakarta")).toBeNull();
  });
});

describe("a room in use", () => {
  beforeEach(() => { io.soon = null; io.use = null; });
  const line = async () => { const x = await RoomSoon({ visit: "v", item: "i", rooms: [{ id: "a", name: "Tindakan 7" }, { id: "b", name: "Tindakan 8" }], tz: "Asia/Jakarta" }); return x && words(renderToStaticMarkup(x)); };
  it("in use first, then what is kept, the earliest hour of both; nothing: no line; one reader down: the other still speaks", async () => {
    expect(await line()).toBeNull();
    io.use = { a: { since: "2026-12-30T08:40:00Z" }, b: { held_from: "2026-12-30T09:00:00Z" } };
    expect(await line()).toContain("Tindakan 7 sedang dipakai sejak 15.40. Pilih ruang lain bila bisa. Sudah dipesan untuk pasien lain sebelum tindakan ini selesai: Tindakan 8 mulai 16.00.");
    io.soon = { b: new Date("2026-12-30T08:50:00Z") };
    expect(await line()).toContain("Tindakan 8 mulai 15.50");
    io.use = null;
    expect(await line()).not.toContain("sedang dipakai");
  });
});

describe("a device that fails", () => {
  it("the way to go on with another device stands under kendala klinik only while that is chosen", () => {
    const form = (outcome: string) => { io.outcome = outcome; try { return words(renderToStaticMarkup(createElement(FinishForm, { ctx, execution: "e", lines: [], signer: false }))); } finally { io.outcome = null; } };
    expect(OTHER_DEVICE).toBe("Mau lanjut dengan alat lain? Jangan selesaikan dulu. Tekan Jeda, lalu Lanjutkan setelah alatnya siap.");
    expect(form("clinic_stop")).toContain(OTHER_DEVICE);
    for (const o of ["", "completed", "medical_stop", "patient_stop"]) expect(form(o)).not.toContain("alat lain");
  });
  const V = "0193e1b2-0000-7000-8000-000000000001";
  const page = async (q: Record<string, string | string[]>) => {
    const s = (LaporPage as (p: object) => { props: { children: { props: { children: { type: (p: object) => Promise<React.ReactElement>; props: object } } } } })({ searchParams: Promise.resolve(q) }).props.children.props.children;
    return renderToStaticMarkup(await s.type(s.props));
  };
  it("the report goes back to the treatment it was opened from; anything else to where it went before", async () => {
    expect(reportDevice(V, "alat-1").href).toBe(`/logbook/alat/lapor?dari=${V}&alat=alat-1`);
    expect(reportDevice(V).href).toBe(`/logbook/alat/lapor?dari=${V}`);
    expect(await page({ dari: V, alat: "alat-1" })).toContain(`kembali /ruang/${V} alat alat-1`);
    expect(await page({ dari: V })).toContain(`href="/ruang/${V}"`);
    expect(await page({ dari: "ruang" })).toContain("kembali /ruang alat -");
    for (const dari of [[V, V], "../kasir", `${V}/x`, "https://contoh.id"]) expect(await page({ dari })).toContain("kembali /logbook/alat alat -");
    expect(await page({ dari: V, alat: "asing" })).toContain("alat -");
  });
});
