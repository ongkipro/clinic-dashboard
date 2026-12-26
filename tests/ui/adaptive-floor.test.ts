// The homes of the people on the clinic floor follow the page's own width (ADAPTIVE.md 4.1, 4.2, 4.8): for every state of the day the cells fill
// their rows on every step, the reading order stays, and the loading page has the shape of the usual day. Markup only; the readers are stood in
// for. Positions in a browser: tests/ui/ringkasan-peran.spec.ts, tests/ui/antrean.spec.ts.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { rowsOf, spansOf } from "./support/grid.ts";

const io = vi.hoisted(() => ({ board: null as unknown, queue: null as unknown, exams: null as unknown, inbox: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/app/(app)/cek-online/today", () => ({ ChecksToday: () => null })); // reads of their own that arrive with the page
vi.mock("../../src/app/(app)/jadwal/permintaan-pasien/asked", async (o) => ({ ...(await o<object>()), AskedToday: () => null }));
vi.mock("../../src/app/(app)/permintaan/waiting", () => ({ RequestsWaiting: () => null }));
vi.mock("../../src/app/(app)/active-zone", () => ({ activeZone: async () => "Asia/Jakarta" })); // the zone of the request, which a test has not
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/app/(app)/hari-ini/data", () => ({ BOARD: ["fo_cashier"], loadHariIni: async () => io.board }));
vi.mock("../../src/app/(app)/antrean/data", () => ({ DISPLAY: ["manager"], REGISTRARS: ["fo_cashier"], loadAntrean: async () => io.queue }));
vi.mock("../../src/app/(app)/pemeriksaan/data", () => ({ READERS: ["doctor"], loadQueue: async () => io.exams }));
vi.mock("../../src/app/(app)/persetujuan/data", () => ({ loadInbox: async () => io.inbox }));
vi.mock("../../src/app/(app)/kasir/paket-saldo/koreksi-sesi/list", () => ({ ReversalsWaiting: () => null }));

import AntreanPage from "../../src/app/(app)/antrean/page";
import HariIniPage from "../../src/app/(app)/hari-ini/page";
import { SHIFT_LOADING } from "../../src/app/(app)/hari-ini/ringkasan/cells";
import type { ShiftSummaryData, TenderRow } from "../../src/app/(app)/hari-ini/ringkasan/model";
import { ShiftSummary } from "../../src/app/(app)/hari-ini/ringkasan/view";
import { PASIENKU_LOADING } from "../../src/app/(app)/pasienku/cells";
import type { ContactRow, PasienkuData, Rows } from "../../src/app/(app)/pasienku/model";
import { Pasienku } from "../../src/app/(app)/pasienku/view";
import PemeriksaanPage from "../../src/app/(app)/pemeriksaan/page";
import PersetujuanList from "../../src/app/(app)/persetujuan/@daftar/page";
import { CS_LOADING } from "../../src/app/(app)/ringkasan/cs/cells";
import type { CsSummaryData } from "../../src/app/(app)/ringkasan/cs/model";
import { CsSummary } from "../../src/app/(app)/ringkasan/cs/view";
import { RoleHomeView } from "../../src/app/(app)/ringkasan/peran/role-home-view";
import { type OwnFigures, OwnFiguresRow } from "../../src/app/(app)/ruang/own-figures";
import { DashboardSkeleton, type SkeletonCell } from "../../src/components/dashboard/skeleton";
import type { KlinisHome } from "../../src/modules/reporting/dashboards/dashboards";
import type { Ticket } from "../../src/modules/visits/queue/queue";
import { STEP_COLUMNS, type Visit } from "../../src/modules/visits/visits";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const TIERS = ["t2", "t3", "t4", "t5", "t6"];
const fills = (out: string, cells: number) => {
  const spans = spansOf(out);
  expect(spans).toHaveLength(cells);
  TIERS.forEach((t, i) => expect(rowsOf(spans, i).every((r) => r === 12), `${t}: ${rowsOf(spans, i)}`).toBe(true));
};
const inOrder = (out: string, ids: string[]) => {
  const at = ids.map((id) => out.indexOf(`id="${id}"`));
  expect(at.every((x) => x >= 0), ids.filter((_, i) => at[i] < 0).join()).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
};
const loading = (cells: readonly SkeletonCell[]) => spansOf(html(h(DashboardSkeleton, { title: "T", cells })));
// A page is <Suspense><Body/></Suspense>, or that first inside its main; the body has no other async part, so it can be awaited and drawn.
type El = { type: string | ((p: unknown) => Promise<React.ReactElement>); props: { children: El & El[] } };
const page = async (Page: (p: never) => unknown) => {
  const el = Page({ searchParams: Promise.resolve({}) } as never) as El;
  const body = (el.type === "main" ? el.props.children[0] : el).props.children as unknown as { type: (p: unknown) => Promise<React.ReactElement>; props: unknown };
  return html(await body.type(body.props));
};

const NAMES = ["Kartika Sari", "Dewi Anggraini Putri", "Hana Kusumawati", "Intan Cahyani", "Maya Lestari", "Nadia Rahma", "Putri Ayu Wulandari", "Sari Melati"];
const at = (hm: string) => new Date(`2026-12-24T${hm}:00+07:00`);
const ctx = { t: "00000000-0000-4000-8000-000000000001", b: "b", r: "fo_cashier", s: "s" };
const kemang = { id: "b", name: "Klinik Estetika Kemang" };

describe("Hari Ini", () => {
  const visit = (i: number, over: Partial<Visit> = {}): Visit => ({
    id: `v${i}`, kind: "booked", checkedInAt: at("09:10"), appointmentId: null, startsAt: at("09:00"), patientId: `p${i}`, patientName: NAMES[i % 8], patientMrn: `RM-00000${i}`, blocker: null, closedAt: null,
    ...Object.fromEntries(STEP_COLUMNS.map((c) => [c, "not_started"])), ...over,
  } as Visit);
  const owing = (i: number) => visit(i, { payment: "in_progress" });
  const arrival = (i: number) => ({ id: `a${i}`, state: "confirmed", startsAt: at(i < 2 ? "10:30" : "16:00"), checkInFrom: at(i < 2 ? "08:30" : "14:00"), patientId: `q${i}`, patientName: NAMES[(i + 4) % 8], patientMrn: `RM-00001${i}`, serviceName: "Facial Glow Signature" });
  const day = (visits: Visit[], arrivals: number, undone: string[] = [], choosing: string[] = []) => {
    io.board = { kind: "ok", ctx, branches: [kemang], branch: kemang, openPack: true, facts: { visits: {}, missing: {}, complaints: {} }, same: { joinable: [], joined: [] }, links: {}, down: [], late: {}, sales: {}, undone, choosing,
      numbers: Object.fromEntries(visits.map((v, i) => [v.id, { number: `A00${i + 1}`, list: "menunggu" }])),
      board: { now: at("10:00"), timezone: "Asia/Jakarta", today: "2026-12-24", visits, arrivals: Array.from({ length: arrivals }, (_, i) => arrival(i)) } };
    return page(HariIniPage as never);
  };
  const closed = visit(7, { closedAt: at("09:50"), payment: "done" });

  // the row names the step in the track's words and what is the matter with it (visit-track/visit-line.tsx)
  const waits = (step: string) => new RegExp(`${step}, langkah \\d+ dari 10[^A-Z]*Menunggu`);
  const words = (o: string) => o.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");
  it("a visit that is paid and not treated waits for the treatment; Tutup Kunjungan is its step only when nothing paid is left", async () => {
    const paid = visit(1, { ...Object.fromEntries(STEP_COLUMNS.map((c) => [c, "done"])), treatment: "not_started" });
    expect(words(await day([paid], 0, ["v1"]))).toMatch(waits("Tindakan"));
    expect(await day([paid], 0, ["v1"])).not.toContain(">Tutup Kunjungan</button>");
    expect(await day([paid], 0)).toContain(">Tutup Kunjungan</button>");
  });
  it("a plan the BC still has to talk over is not closed as the next step", async () => {
    const examined = { ...visit(1, { intake: "done", doctor: "done" }), patientName: "Sari Sintetis" } as Visit;
    const board = async (choosing: string[]) => { const b = day([examined], 0, [], choosing); (io.board as { numbers: Record<string, { list: string }> }).numbers.v1.list = "dilayani"; return b; };
    expect(words(await board(["v1"]))).toMatch(waits("Pilihan"));
    expect(await board(["v1"])).not.toContain(">Tutup Kunjungan</button>");
    expect(await board([])).toContain(">Tutup Kunjungan</button>");
  });
  it("an appointment whose time is over says so, with the way to call her or mark her; one still to come does not", async () => {
    await day([], 0);
    (io.board as { board: { arrivals: unknown[] } }).board.arrivals = [{ ...arrival(0), startsAt: at("08:45") }, arrival(1)];
    const out = words(await page(HariIniPage as never));
    expect(out.match(/Lewat jamnya/g)).toHaveLength(1);
    expect(out).toContain("2 belum datang, 1 lewat jamnya");
    expect(out.match(/hubungi atau tandai tidak datang/g)).toHaveLength(1);
  });
  it("the open visits stand in the order the patients came", async () => {
    const early = { ...visit(5), checkedInAt: at("07:10"), patientName: "Awal Sintetis" } as Visit, late = { ...visit(1), checkedInAt: at("09:10"), patientName: "Akhir Sintetis" } as Visit;
    const out = words(await day([late, early], 0));
    expect(out.indexOf("Awal Sintetis")).toBeLessThan(out.indexOf("Akhir Sintetis"));
  });
  it("who pays and who comes stand one above the other: over the width on a tablet, at the left of the open visits from t4", async () => {
    const out = await day([owing(0), owing(1), visit(2), visit(3), visit(4), closed], 4);
    expect(spansOf(out)).toEqual([[12, 12, 5, 4, 4], [12, 12, 7, 8, 8], [12, 12, 12, 12, 12]]);
    inOrder(out, ["belum-dibayar", "belum-datang", "kunjungan", "selesai"]);
  });
  it.each([["only open visits", [visit(1)], 0, 1], ["only arrivals", [], 3, 1], ["arrivals and a finished visit", [closed], 2, 2], ["only finished", [closed], 0, 1]] as const)("fills its rows: %s", async (_, visits, arrivals, cells) => {
    fills(await day([...visits], arrivals), cells);
  });
});

describe("Antrean", () => {
  const ticket = (i: number, state: Ticket["state"]): Ticket => ({ id: `t${i}`, number: `A00${i}`, seq: i, state, calledAt: state === "called" ? at("09:40") : null, roomId: null, roomName: null, visitId: `v${i}`, kind: "booked", patientId: `p${i}`, patientName: NAMES[i % 8], patientMrn: `RM-00000${i}` });
  const queue = (states: Ticket["state"][], role = "manager") => {
    io.queue = { kind: "ok", ctx, role, branches: [kemang], branch: kemang, facts: { visits: {}, missing: {}, complaints: {} }, pickBranch: false, openPack: true,
      board: { now: at("10:00"), timezone: "Asia/Jakarta", today: "2026-12-24", branchId: "b", tickets: states.map((s, i) => ticket(i + 1, s)), rooms: [{ id: "r1", name: "Ruang Facial 1" }], displays: [] } };
    return page(AntreanPage as never);
  };
  it("waiting, called and the forms: two columns with the forms under them, three on a wide screen; finished numbers last", async () => {
    const out = await queue(["waiting", "waiting", "waiting", "called", "skipped", "done"]);
    expect(spansOf(out)).toEqual([[12, 6, 6, 5, 5], [12, 6, 6, 4, 4], [12, 12, 12, 3, 3], [12, 12, 12, 12, 12]]);
    inOrder(out, ["menunggu", "dipanggil", "dilewati", "datang", "layar", "selesai"]);
  });
  it("who is being served stands alone at the right; what the desk does stands at the left, so no half is empty", async () => {
    queue(["waiting", "called", "called", "called"]);
    const q = io.queue as { facts: { visits: Record<string, unknown> }; board: { tickets: { roomName: string | null }[] } };
    q.board.tickets[2].roomName = "Ruang Lama";
    for (const v of ["v3", "v4"]) q.facts.visits[v] = { patientId: "p3", purpose: null, service: null, servedAt: at("09:50"), package: null };
    const out = await page(AntreanPage as never);
    fills(out, 2);
    inOrder(out, ["menunggu", "dipanggil", "datang", "dilayani"]);
    expect(out).toContain("dilayani sejak 09.50"); // and no longer in the room she was called to
    expect(out).not.toContain("Ruang Lama");
  });
  it.each([["nobody", [], 2], ["one list", ["waiting"], 2], ["only called", ["called"], 2], ["all finished", ["done"], 3]] as const)("the walk-in form stands beside the list: %s", async (_, states, cells) => {
    for (const role of ["manager", "fo_cashier"]) {
      const out = await queue([...states], role);
      fills(out, cells);
      expect(spansOf(out)[1]).toEqual([12, 5, 5, 4, 4]);
    }
  });
});

describe("Ringkasan CS", () => {
  const n = (x: number) => ({ state: "value", n: x }) as const;
  const week = (label: string, num: number) => ({ label, within: { state: "value", num, den: 10 } as const });
  const cs = (chart: boolean, late: number) => html(h(CsSummary, { scope: "Semua Cabang", state: { kind: "ready", data: {
    slaMinutes: 15, newToday: n(9), inboxHref: { unassigned: "/pesan", overdue: "/pesan" }, unconfirmed: [], lowSurveys: { count: n(2), href: "/lead/survei" },
    waiting: Array.from({ length: late }, (_, i) => ({ id: `l${i}`, contact: NAMES[i], source: "whatsapp", branch: "Kemang", assigned: true, waitingMinutes: 40 + i, href: "/pesan/a" })),
    k14: { median: 12, within: { state: "value", num: 18, den: 20 }, within15: { state: "value", num: 16, den: 20 }, slaMix: [{ minutes: 15, leads: 20, within: 18 }], href: "/lead", trend: chart ? [week("M1", 9), week("M2", 7)] : [] },
    k13: { period: "Desember 2026", rows: (["instagram", "whatsapp", "tiktok", "website"] as const).map((source, i) => ({ source, lead: 20 - i, booked: 8, arrived: 5, paid: 3, href: "/lead" })) },
  } as unknown as CsSummaryData } }));
  it("fills its rows in every state, and the people who wait stand beside the trend", () => {
    expect(spansOf(cs(true, 5))).toEqual([[12, 7, 7, 5, 5], [12, 5, 5, 3, 3], [12, 12, 12, 4, 4]]);
    inOrder(cs(true, 5), ["respons", "lead-lewat", "sumber"]);
    fills(cs(true, 0), 2); fills(cs(false, 5), 2); fills(cs(false, 0), 1);
    expect(loading(CS_LOADING)).toEqual(spansOf(cs(true, 5)));
  });
  it("the table alone in its row fills the frame", () => {
    for (const out of [cs(false, 0), cs(true, 5)]) expect(out).not.toMatch(/id="sumber"[^>]*max-w-/);
  });
});

describe("Ringkasan Shift", () => {
  const v = (rp: number) => ({ state: "value", rp }) as const, c = (n: number) => ({ count: { state: "value", n } as const, href: "/a" });
  const tender = (method: TenderRow["method"]): TenderRow => ({ method, payments: 3, received: v(1_200_000), paidOut: v(0), href: "/a" });
  const shift = (others: number) => html(h(ShiftSummary, { branch: "Kemang", day: "Kamis", zone: "WIB", state: { kind: "ready", data: {
    shift: { label: "Shift pagi", cashier: "Rina", state: "open", openedAt: "08.00 WIB", href: "/a" }, tenders: { state: "value", rows: [tender("cash"), tender("qris"), tender("edc"), tender("transfer")] },
    moneyIn: { ...v(4_800_000), href: "/a" }, sales: { ...v(5_000_000), href: "/a" }, arrivals: c(12), noShows: c(0), openVisits: c(3), unpaid: { ...c(2), total: v(450_000) },
    others: Array.from({ length: others }, (_, i) => ({ label: `Shift ${NAMES[i]}`, href: `/b${i}` })),
  } satisfies ShiftSummaryData } }));
  it("the other open shifts stand beside the totals; alone, the totals fill the row", () => {
    expect(spansOf(shift(2))).toEqual([[12, 8, 8, 8, 8], [12, 4, 4, 4, 4]]);
    fills(shift(0), 1);
    expect(shift(0)).not.toMatch(/id="tender"[^>]*max-w-/);
    expect(loading(SHIFT_LOADING)).toEqual(spansOf(shift(0)));
  });
});

describe("Pasienku", () => {
  const rows = (n: number): Rows<ContactRow> => ({ state: "value", rows: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, patient: NAMES[i], mrn: `RM-${i}`, reason: "control_due", dueOn: "2026-12-24", overdue: i === 0, href: "/pasien/a" })) });
  const none = { state: "value", rows: [] } as const;
  const visits = (n: number) => ({ state: "value", rows: rows(n).state === "value" ? Array.from({ length: n }, (_, i) => ({ visitId: `v${i}`, patient: NAMES[i], mrn: `RM-${i}`, arrived: "09.05 WIB", minutes: 20, href: "/pendampingan/a" })) : [] }) as const;
  const bc = (arrived: number, contact: number, waiting: number, over: Partial<PasienkuData> = {}) => html(h(Pasienku, { staff: "Tiara", branch: "Kemang", state: { kind: "ready", data: {
    arrived: visits(arrived), contact: rows(contact), waiting: visits(waiting), unselected: none, packages: none,
    dormant: { state: "unavailable", reason: "-" }, k9: { state: "unavailable", reason: "-" }, commission: { amount: { state: "value", rp: 459_750 }, href: "/saya/komisi" },
    target: { period: "Desember 2026", closing: { state: "value", rp: 9_195_000 }, target: { state: "value", rp: 25_000_000 }, plansActual: 4, plansTarget: 15, href: "/saya/target" }, ...over,
  } as PasienkuData } }));
  it.each([["nothing left", 0, 0, 0, 2], ["one short list", 0, 2, 0, 3], ["one long list", 0, 6, 0, 2], ["two alike", 5, 6, 0, 3], ["long beside short", 0, 6, 1, 4], ["three alike", 4, 5, 4, 4], ["short, then two alike", 1, 6, 6, 4]] as const)("fills its rows: %s", (_, a, c, w, cells) => {
    fills(bc(a, c, w), cells);
  });
  it("the target stands in the row of the last lists, after them; the loading page has the shape of two lists", () => {
    inOrder(bc(5, 6, 0), ["pendampingan", "hubungi", "kpi-k19", "kpi-k17"]);
    expect(spansOf(bc(5, 6, 0))).toEqual([[6, 4, 4, 4, 4], [6, 4, 4, 4, 4], [12, 4, 4, 4, 4]]);
    expect(spansOf(bc(4, 5, 4)).map((s) => s[3])).toEqual([3, 3, 3, 3]);
    expect(loading(PASIENKU_LOADING)).toEqual(spansOf(bc(5, 6, 0)));
  });
});

describe("Ringkasan Klinis", () => {
  const fh = (corrections: number, credentials: number) => html(h(RoleHomeView, { data: {
    home: "klinis", today: "2026-12-24", complaints_open: 1, satusehat_rejected: 0, incidents_open: 1,
    corrections_pending: Array.from({ length: corrections }, (_, i) => ({ id: `k${i}`, requested_at: "2026-12-20", requested_by: NAMES[i] })),
    credentials_expiring: Array.from({ length: credentials }, (_, i) => ({ id: `s${i}`, staff: NAMES[i], kind: "str", expires_on: "2027-01-20" })),
  } as unknown as KlinisHome }));
  it("the lists share their row under the figures; one alone is as wide as the page, none leaves the figures alone", () => {
    fills(fh(3, 4), 2); fills(fh(2, 0), 1); expect(spansOf(fh(0, 0))).toEqual([]);
  });
});

describe("the own figures on top of Ruang", () => {
  const item = (n: string, execution: object | null = null) => ({ plan_item_id: n, name: n, execution });
  const seen = (id: string, items: object[], o: object = {}) => ({ visit_id: id, patient_name: `Pasien ${id}`, patient_mrn: id, checked_in_at: "2026-12-24T02:00:00Z", closed: false, blocker: null, room: null, items, ...o }) as never;
  const own = (o: OwnFigures, visits: never[] = []) => html(h(OwnFiguresRow, { own: o, visits, waits: new Map(), tz: "Asia/Jakarta" }));
  const card = (out: string, id: string) => out.slice(out.indexOf(`data-metric="${id}"`), out.indexOf("</section>", out.indexOf(`data-metric="${id}"`))).replace(/<[^>]+>/g, " ");
  const commission = { month: "2026-12", amount: 150_000, href: "/saya/komisi?bulan=2026-12" };
  it("the next booking stands apart from the next patient, and says the patient has not arrived", () => {
    const out = own({ booking: { at: "2026-12-24T01:15:00Z", patientName: "Kartika Sari", serviceName: "Facial Glow", href: "/jadwal?cabang=b" }, commission }, [seen("a", [item("Laser")])]);
    expect(card(out, "janji")).toMatch(/08\.15 WIB[\s\S]*Kartika Sari · Facial Glow\. Belum datang\./);
    expect(card(out, "berikutnya")).toMatch(/Pasien a[\s\S]*Laser/);
    expect(card(out, "komisi")).toContain("Rp150.000");
    expect(out).toContain('href="/jadwal?cabang=b"');
    expect(out).toContain('href="/ruang/a"');
    inOrder(out, ["kpi-berikutnya", "kpi-janji", "kpi-komisi"]);
  });
  it("nobody waiting and no booking left are said, and what could not be read is not 'none' and not zero", () => {
    const none = own({ booking: null, commission });
    expect(card(none, "janji")).toContain("Tidak ada janji lagi hari ini.");
    expect(card(none, "berikutnya")).toContain("Tidak ada pasien yang menunggu tindakan.");
    const failed = own({});
    for (const id of ["janji", "komisi"]) expect(card(failed, id), id).toContain("Belum tersedia");
    expect(card(failed, "janji")).not.toContain("Tidak ada janji");
    expect(card(failed, "komisi")).not.toMatch(/Rp\s*0/);
  });
  it("who is treated or finished is not the next patient", () => {
    expect(card(own({ booking: null }, [seen("a", [item("Laser", { state: "running" })]), seen("b", [item("Facial")], { closed: true })]), "berikutnya")).toContain("Tidak ada pasien");
  });
});

describe("lists that are a home", () => {
  const visit = (i: number) => ({ id: `v${i}`, checked_in_at: `2026-12-24T0${i + 1}:10:00Z`, patient_id: `p${i}`, patient_name: NAMES[i], patient_mrn: `RM-00000${i}`, cautions: i % 2, closed: false, intake: "sent", doctor: "", intake_state: i < 2 ? "sent" : null, exam_state: null, author_name: null });
  const draft = { visit_id: "x", exam_id: "e", checked_in_at: "2026-12-22T03:00:00Z", days: 2, patient_name: "Sari Melati", patient_mrn: "RM-000090", author_id: "s", author_name: "dr. Larasati" };
  const doctor = (visits: number, total: number) => {
    io.exams = { kind: "ok", ctx: { ...ctx, r: "doctor" }, queue: { branch_name: "Kemang", visits: Array.from({ length: visits }, (_, i) => visit(i)) }, now: "2026-12-24T07:00:00Z", isDoctor: true, signs: true, packages: new Map(), noAllergy: new Set(), allergyAnswers: new Map(),
      unsigned: { today: "2026-12-24", timezone: "Asia/Jakarta", branch_name: "Kemang", total, exams: Array.from({ length: total }, (_, i) => ({ ...draft, visit_id: `x${i}`, exam_id: `e${i}` })), elsewhere: [] } };
    return page(PemeriksaanPage as never);
  };
  it("Antrean Dokter: the drafts of earlier days stand beside the queue, are kept without a queue, and leave no column when there are none", async () => {
    expect(await doctor(4, 3)).toMatch(/data-slot="list-side" class="[^"]*grid[^"]*"[\s\S]*Sari Melati/);
    const alone = await doctor(0, 3);
    expect(alone).toContain("Sari Melati");
    expect(alone).not.toContain("list-side");
    expect(await doctor(4, 0)).not.toContain("list-side");
  });
  it("Antrean Dokter: a facility head who is a doctor too is sent to that role; nobody else is", async () => {
    await doctor(2, 0);
    const as = async (o: object) => { io.exams = { ...(io.exams as object), ...o }; return page(PemeriksaanPage as never); };
    expect(await as({ isDoctor: false, alsoDoctor: true })).toMatch(/Anda juga Dokter di klinik ini\.[\s\S]*href="\/saya\/peran"/);
    expect(await as({ isDoctor: false, alsoDoctor: false })).not.toContain("Anda juga Dokter");
  });
  const inbox = (types: number) => {
    const all = [["record_late_correction", "Koreksi rekam medis"], ["stock_adjustment", "Penyesuaian stok"], ["refund", "Pengembalian dana"]].slice(0, types).map(([key, label]) => ({ key, label, count: 2 }));
    io.inbox = { kind: "ok", type: null, types: all, more: false, lateCorrections: 0, rows: all.flatMap((t, i) => [0, 1].map((n) => ({ id: `r${i}${n}`, typeLabel: t.label, what: "Kunjungan 20 Des 2026", reason: "Salah tulis", requesterName: NAMES[i + n], requestedAs: "nurse", branchName: "Klinik Estetika Kemang", requestedAt: at("08:15"), amountRupiah: null }))) };
    return page(PersetujuanList as never);
  };
  it("Persetujuan: the list has its rows, and names the kinds with their counts only when there is a choice", async () => {
    const list = await inbox(3);
    expect(list).toContain('data-pane="list"');
    expect(list).toContain('href="/persetujuan/r00"');
    expect(list).toContain('name="jenis"'); // the kinds with their counts are the options of this field
    expect(await inbox(1)).not.toContain('name="jenis"');
  });
});
