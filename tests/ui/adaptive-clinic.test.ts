// The clinical pages on a tablet and a desktop (ADAPTIVE.md 4.8, 4.11, 13): a complaint, an incident, a request and a letter open beside their
// list; what the open record says leaves the narrow row; the plan stands beside the examination. Markup only, made-up rows, readers stood in for.
import { readdirSync, readFileSync } from "node:fs";
import { Writable } from "node:stream";
import { createElement as h, type ReactNode } from "react";
import { renderToPipeableStream, renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ list: null as unknown, one: null as unknown, segments: [] as string[], path: "/keluhan" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not found"); }, useRouter: () => ({ refresh() {} }),
  usePathname: () => io.path, useSearchParams: () => new URLSearchParams(), useSelectedLayoutSegments: () => io.segments,
}));
vi.mock("../../src/app/(app)/keluhan/data", () => ({ loadList: async () => io.list, loadDetail: async () => io.one }));
vi.mock("../../src/app/(app)/keluhan/insiden/data", () => ({ loadIncidents: async () => io.list, loadIncident: async () => io.one, loadQuestion: async () => null }));
vi.mock("../../src/app/(app)/permintaan/data", () => ({ SUBSTITUTION_DECIDERS: new Set(["doctor"]), loadList: async () => io.list, loadDetail: async () => io.one }));
vi.mock("../../src/app/(app)/kasir/paket-saldo/koreksi-sesi/list", () => ({ ReversalsWaiting: () => null }));

import KeluhanDaftar from "../../src/app/(app)/keluhan/@daftar/page";
import InsidenDaftar from "../../src/app/(app)/keluhan/insiden/@daftar/page";
import InsidenDetail from "../../src/app/(app)/keluhan/insiden/[id]/page";
import InsidenLayout from "../../src/app/(app)/keluhan/insiden/layout";
import KeluhanLayout from "../../src/app/(app)/keluhan/layout";
import KeluhanPage from "../../src/app/(app)/keluhan/page";
import PermintaanDaftar from "../../src/app/(app)/permintaan/@daftar/page";
import PermintaanDetail from "../../src/app/(app)/permintaan/[id]/page";
import PermintaanLayout from "../../src/app/(app)/permintaan/layout";
import { RoleHomeView } from "../../src/app/(app)/ringkasan/peran/role-home-view";
import type { KlinisHome } from "../../src/modules/reporting/dashboards/dashboards";
import { rowsOf, spansOf } from "./support/grid.ts";

const ID = "00000000-0000-4000-8000-000000000001";
const NOW = "2026-12-24T05:00:00Z";
const ctx = { t: "t", r: "facility_head", b: "b" };
const query = { searchParams: Promise.resolve({}) };
const record = { params: Promise.resolve({ id: ID }), ...query };

/** The server parts are async: drawn as a stream and read when all of it is there. A part that fails, fails the test. */
const draw = (node: ReactNode) => new Promise<string>((done, fail) => {
  let out = "";
  const errors: unknown[] = [];
  const stream = renderToPipeableStream(node, {
    progressiveChunkSize: Infinity, // in the order of the page: a large part is not sent after the rest
    onError: (e) => { errors.push(e); }, onShellError: fail,
    onAllReady: () => { stream.pipe(new Writable({ write(c, _, next) { out += c; next(); }, final(next) { next(); if (errors.length > 0) fail(errors[0]); else done(out); } })); },
  });
});
const at = (path: string, id?: string) => { io.path = id ? `${path}/${id}` : path; io.segments = id ? [id] : []; };
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe("Keluhan", () => {
  const row = { id: ID, branch_name: "Kemang", patient_id: "p", patient_name: "Intan Cahyani", patient_mrn: "RM-000001", visit_id: null, kind: "klinis", source: "staff_flag", triage: "kuning", category: null, state: "open",
    due_at: "2026-12-24T07:00:00Z", overdue: false, assigned_to: null, assigned_to_name: null, flagged_by: "f", flagged_by_name: "Tiara Anindya", flagged_as: "bc", created_at: "2026-12-24T02:00:00Z", resolved_at: null, content: true, summary: "Bengkak" };
  const load = (tasks: object[]) => { io.list = { kind: "ok", ctx, role: "facility_head", nowMs: Date.parse(NOW), list: { role: "facility_head", tasks } }; };
  const page = () => { at("/keluhan"); return draw(h(KeluhanLayout, { daftar: h(KeluhanDaftar, query), children: h(KeluhanPage, query) })); };
  it("the list stands with a place for the complaint, in one main; the counts beside it name no patient", async () => {
    load([row, { ...row, id: ID.replace(/1$/, "2"), patient_name: "Hana Kusumawati", overdue: true }]);
    const out = await page();
    expect(count(out, /<main/g)).toBe(1);
    expect(out).toContain('data-pane="list"');
    expect(out).toContain("Pilih keluhan");
    const beside = out.slice(out.indexOf('id="keluhan-terbuka"'));
    expect(beside).toMatch(/Keluhan klinis[\s\S]*2 terbuka[\s\S]*1 lewat target/);
    expect(beside).not.toMatch(/Intan|Hana|Bengkak/);
  });
  it("who reported it and the target leave the row only where the complaint stands beside the list", async () => {
    load([row]);
    expect(await page()).toMatch(/dilaporkan 3 jam lalu<span class="@t4\/page:hidden">[^<]*oleh Tiara Anindya[^<]*target respons/);
  });
  it("without a complaint there is one page, no empty column", async () => {
    load([]);
    expect(await page()).not.toContain('data-pane="list"');
  });
});

describe("Insiden", () => {
  const row = { id: ID, branch_id: "b", classification: "knc", occurred_at: NOW, state: "investigating", summary: "Serum tertukar", immediate_response: "Dihentikan", reported_at: NOW, reported_as: "nurse", reported_name: "Putri", mine: false, has_patient: false, late: false, officer_name: "dr. Larasati", open_reports: 0 };
  const open = (more: object) => {
    io.list = { kind: "ok", ctx, branch: { id: "b", name: "Kemang" }, branches: [], wide: false, list: { role: "facility_head", register: true, can_report: true, can_handle: true, incidents: [row] } };
    io.one = { kind: "ok", ctx, incident: { ...row, can_handle: true, needs_reviewer: false, can_add_report: true, today: "2026-12-24", reports: [], events: [], ...more } };
    at("/keluhan/insiden", ID);
    return draw(h(InsidenLayout, { daftar: h(InsidenDaftar, query), children: h(InsidenDetail, record) }));
  };
  it("the incident is the only heading of the page, beside its register", async () => {
    const out = await open({});
    expect(count(out, /<main/g)).toBe(1);
    expect(out.match(/<h1[^>]*>[^<]*/g)?.map((x) => x.replace(/<[^>]*>/, ""))).toEqual(["Kejadian Nyaris Cedera (KNC)"]);
    expect(out).toContain('aria-current="page"');
  });
  it("an incident just taken says that nothing is recorded yet; a recorded investigation replaces it", async () => {
    expect(await open({})).toMatch(/Hasil investigasi[\s\S]{0,120}Belum dicatat/);
    const done = await open({ investigated_at: NOW, investigation: "Kemasan mirip", root_cause: "Rak" });
    expect(done).toContain("Kemasan mirip");
    expect(done).not.toContain("Belum dicatat");
  });
});

describe("Permintaan Klinis", () => {
  it("one decision form is in reach: in the row until the request stands beside the list, then in the request", async () => {
    const row = { id: ID, visit_id: "v", plan_id: "pl", kind: "addition", state: "pending", patient_id: "p", patient_name: "Intan Cahyani", patient_mrn: "RM-000001", plan_title: "Rencana", plan_condition: "Jerawat", item_name: "Filler", target_name: null, target_qty: null, stage: 1, qty: 1, price_impact: 600000,
      requested_by: "n", requested_as: "nurse", requested_at: NOW, requester_name: "Putri", decided_as: null, decided_at: null, decider_name: null, visit_open: true, consent: null, can_decide: true, can_cancel: false, full: true, reason: "Diminta pasien" };
    const doctor = { ...ctx, r: "doctor" };
    io.list = { kind: "ok", ctx: doctor, role: "doctor", requests: [row], substitutions: [] };
    io.one = { kind: "ok", ctx: doctor, role: "doctor", staffId: "d", request: row };
    at("/permintaan", ID);
    const out = await draw(h(PermintaanLayout, { daftar: h(PermintaanDaftar, query), children: h(PermintaanDetail, record) }));
    const [list, open] = [out.slice(0, out.indexOf('data-slot="record-pane"')), out.slice(out.indexOf('data-slot="record-pane"'))];
    expect(list).toMatch(/class="grid min-w-0 @t4\/page:hidden"><form/);
    expect(count(list, /<form/g)).toBe(1);
    expect(open).toMatch(/<form[^>]*aria-label="Putuskan/);
    expect(open).toContain("Diminta pasien");
    // The allergies stand beside the decision; unread is said, and a reader who decides nothing gets no box.
    const detail = async (cautions?: object[] | null) => { io.one = { kind: "ok", ctx: doctor, role: "doctor", staffId: "d", request: row, cautions }; return draw(h(PermintaanDetail, record)); };
    expect(await detail([{ kind: "allergy", value: "Lidokain", status: "verified" }])).toContain("Lidokain");
    expect(await detail(null)).toContain("Alergi belum dapat ditampilkan");
    expect(await detail()).not.toMatch(/[Aa]lergi/);
  });
});

describe("Ringkasan Klinis with permits and devices", () => {
  const data = { home: "klinis", today: "2026-12-24", complaints_open: 3, satusehat_rejected: 0, incidents_open: 1, corrections_pending: [{ id: "k", requested_at: "2026-12-20", requested_by: "Kartika Sari" }], credentials_expiring: [{ id: "s", staff: "Dewi Putri", kind: "str", expires_on: "2027-01-20" }] } as unknown as KlinisHome;
  const waiting = { permits: { n: 1, href: "/staf?segmen=kredensial&status=tanpa" }, devices: { n: 1, href: "/logbook?tab=calibration" }, without: [{ id: "w", name: "Maya Lestari" }], overdue: [{ id: "o", device: "Laser Satu", kind: "calibration" as const, due: "2026-12-20" }] };
  it("four lists stand two by two under the figures on every step, and none has rows for complaints or incidents", () => {
    const out = renderToStaticMarkup(h(RoleHomeView, { data, waiting }));
    const spans = spansOf(out);
    expect(spans).toHaveLength(4); // the figures stand over the grid
    [0, 1, 2, 3, 4].forEach((i) => expect(rowsOf(spans, i).every((r) => r === 12), `${i}: ${rowsOf(spans, i)}`).toBe(true));
    expect(out).toMatch(/Maya Lestari[\s\S]*Laser Satu[\s\S]*Kalibrasi jatuh tempo 20 Des 2026/);
    expect(out).not.toMatch(/id="rk-(keluhan|insiden)"/);
  });
});

describe("one set of steps", () => {
  const app = "src/app/(app)";
  const files = ["pemeriksaan", "pendampingan", "persetujuan-tindakan", "ruang", "permintaan", "apotek", "keluhan", "templat"].flatMap((d) => readdirSync(`${app}/${d}`, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => `${app}/${d}/${f}`));
  it("no clinical page arranges its columns by the window", () => {
    expect(files.length).toBeGreaterThan(40);
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/(^|[\s"'`])min-\[\d+px\]:grid-cols|orientation:/m);
  });
  it("the plan stands beside the examination from t3, and the allergy stands over both, outside every column", () => {
    const exam = readFileSync(`${app}/pemeriksaan/[visitId]/page.tsx`, "utf8");
    expect(exam).toContain("@min-[60em]:grid-cols-[minmax(0,1fr)_22em]");
    const [warning, columns, history] = ['aria-label="Peringatan dan rencana aktif"', "${panes}", 'id="riwayat-h"'].map((x) => exam.indexOf(x));
    expect(warning).toBeGreaterThan(0);
    expect([warning, columns, history]).toEqual([warning, columns, history].sort((a, b) => a - b));
  });
});
