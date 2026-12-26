// Under "Semua Cabang" a page of one branch asks which one and never opens the first branch by name as if it were all. The branch in the address opens it, a
// branch the reader does not have (another clinic's, which RLS leaves out of the list) is never read, and a person with one branch sees no question.
// The request and the readers are replaced; what the database refuses is in tests/isolation.
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const B1 = "00000000-0000-4000-8000-0000000000b1", B2 = "00000000-0000-4000-8000-0000000000b2", FOREIGN = "00000000-0000-4000-8000-0000000000ff";
const named = (id: string, name: string) => ({ id, name, address: null, timezone: "Asia/Jakarta", closedAt: null });
const io = vi.hoisted(() => ({ role: "owner", active: undefined as string | undefined, branches: [] as unknown[], waits: undefined as unknown, read: [] as string[], doctors: null as unknown }));
// Every reader stops at the branch it was asked for: which one is all this file wants to know.
const stop = vi.hoisted(() => (at: number) => async (...a: unknown[]) => { io.read.push(String(a[at])); throw new Error("read"); });
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams(), useSelectedLayoutSegments: () => [] }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({}), requestContext: async () => ({ kind: "ok", active: { clinic: { name: "Klinik Uji" }, staffName: "Uji", branches: io.branches, context: { tenantId: "t", actingRole: io.role, activeBranchId: io.active } } }) }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({ query: async () => ({ rows: [{ t: "08:00" }] }) }) }));
vi.mock("../../src/modules/org/branches/branches", async (o) => ({ ...(await o<object>()), listBranches: async () => io.branches }));
vi.mock("../../src/components/shell/counts", async (o) => ({ ...(await o<object>()), opensAt: async () => io.waits }));
vi.mock("../../src/modules/safety/safety", async (o) => ({ ...(await o<object>()), incidentList: stop(1), logbookOverview: stop(1), incidentPatientOptions: stop(1) }));
vi.mock("../../src/modules/safety/devices", async (o) => ({ ...(await o<object>()), deviceCards: stop(1) }));
vi.mock("../../src/modules/safety/quality", async (o) => ({ ...(await o<object>()), qualityYear: stop(1) }));
vi.mock("../../src/modules/safety/recap", async (o) => ({ ...(await o<object>()), activityRecap: stop(1), wasteRecap: stop(1) }));
vi.mock("../../src/modules/clinical/complaints/followed", async (o) => ({ ...(await o<object>()), complaintRecap: stop(2) }));
vi.mock("../../src/modules/treatment/record", async (o) => ({ ...(await o<object>()), controlRequests: stop(1) }));
vi.mock("../../src/modules/visits/waiting/waiting", async (o) => ({ ...(await o<object>()), visitWaitsOrNull: async () => null }));
vi.mock("../../src/modules/scheduling/rosters/duty", async (o) => ({ ...(await o<object>()), dutyToday: stop(1) }));
vi.mock("../../src/modules/visits/visits", async (o) => ({ ...(await o<object>()), today: stop(1) }));
vi.mock("../../src/modules/cashier/shifts/shifts", async (o) => ({ ...(await o<object>()), myShift: stop(1) }));
vi.mock("../../src/app/(app)/jadwal/dokter/data", () => ({ loadDoctors: async () => ({ kind: "ok", ctx: { t: "t", r: io.role, b: io.active ?? "" }, role: io.role, schedule: io.doctors }) }));

type Q = Record<string, string>;
type El = ReactElement<{ children: El; searchParams: unknown }> & { type: (p: unknown) => Promise<ReactElement> | El };
/** The page's own Body, found under its Main and Suspense. */
async function page(module: Promise<{ default: unknown }>, q: Q = {}): Promise<string> {
  let el = ((await module).default as (p: unknown) => El)({ searchParams: Promise.resolve(q) });
  while (!el.props.searchParams) el = el.props.children;
  let out: ReactElement | null = await el.type(el.props);
  if (typeof out?.type === "function" && out.type.constructor.name === "AsyncFunction") out = await (out.type as unknown as (p: unknown) => Promise<ReactElement>)(out.props);
  return renderToStaticMarkup(h("div", null, out)).replaceAll("&amp;", "&");
}
const PAGES: [path: string, role: string, load: () => Promise<{ default: unknown }>, keep?: Q][] = [
  ["/keluhan/insiden", "owner", () => import("../../src/app/(app)/keluhan/insiden/@daftar/page")],
  ["/keluhan/insiden/baru", "central_cs", () => import("../../src/app/(app)/keluhan/insiden/baru/page"), { keluhan: "00000000-0000-4000-8000-00000000000a" }],
  ["/keluhan/rekap", "owner", () => import("../../src/app/(app)/keluhan/rekap/page"), { bulan: "2026-11" }],
  ["/logbook", "owner", () => import("../../src/app/(app)/logbook/page"), { tab: "temperature" }],
  ["/logbook/kartu-suhu", "owner", () => import("../../src/app/(app)/logbook/kartu-suhu/page")],
  ["/logbook/kartu-reaksi", "owner", () => import("../../src/app/(app)/logbook/kartu-reaksi/page")],
  ["/logbook/alat", "auditor", () => import("../../src/app/(app)/logbook/alat/page")],
  ["/jadwal/dokter", "central_cs", () => import("../../src/app/(app)/jadwal/dokter/page"), { tampilan: "hari-ini" }],
  ["/jadwal/kontrol", "central_cs", () => import("../../src/app/(app)/jadwal/kontrol/page")],
  ["/hari-ini", "owner", () => import("../../src/app/(app)/hari-ini/page"), { tampilan: "menunggu" }],
  ["/hari-ini/ringkasan", "owner", () => import("../../src/app/(app)/hari-ini/ringkasan/page")],
  ["/kepatuhan/mutu", "owner", () => import("../../src/app/(app)/kepatuhan/mutu/page"), { bulan: "2026-11" }],
  ["/kepatuhan/mutu/cetak", "owner", () => import("../../src/app/(app)/kepatuhan/mutu/cetak/page"), { tahun: "2026" }],
  ["/kepatuhan/rekap", "admin_pusat", () => import("../../src/app/(app)/kepatuhan/rekap/page"), { bagian: "limbah", semester: "2026-1" }],
  ["/kepatuhan/rekap/cetak", "owner", () => import("../../src/app/(app)/kepatuhan/rekap/cetak/page"), { bulan: "2026-11" }],
];
const asked = (out: string) => out.includes('id="pilih-cabang"');
const choices = (out: string, path: string) => [...out.matchAll(/href="([^"]+)"/g)].map((m) => new URL(m[1], "http://x")).filter((u) => u.pathname === path && u.searchParams.has("cabang"));

beforeEach(() => { io.active = undefined; io.branches = [named(B1, "Kemang"), named(B2, "Menteng")]; io.waits = undefined; io.read = []; io.doctors = { branches: io.branches }; });

describe.each(PAGES)("%s", (path, role, load, keep = {}) => {
  beforeEach(() => { io.role = role; });
  it("asks under Semua Cabang, reads no branch, and keeps the filters in each answer", async () => {
    const out = await page(load(), keep);
    expect(asked(out)).toBe(true);
    expect(io.read).toEqual([]);
    const links = choices(out, path);
    expect(links.map((u) => u.searchParams.get("cabang"))).toEqual([B1, B2]);
    for (const u of links) expect(Object.fromEntries(u.searchParams)).toMatchObject(keep);
  });
  it("opens the branch of the address, the header's branch, and the only branch without a question", async () => {
    const opens = async (q: Q) => { io.read = []; await page(load(), { ...keep, ...q }).catch((e: Error) => { if (e.message !== "read") throw e; }); return io.read; };
    expect(await opens({ cabang: B2 })).toEqual([B2]);
    io.active = B2;
    expect(await opens({})).toEqual([B2]);
    io.active = undefined;
    io.branches = [named(B1, "Kemang")];
    expect(await opens({})).toEqual([B1]);
  });
  it("a branch of another clinic in the address is not read: it asks, and does not repeat it", async () => {
    const out = await page(load(), { ...keep, cabang: FOREIGN });
    expect(asked(out)).toBe(true);
    expect(io.read).toEqual([]);
    expect(out).not.toContain(FOREIGN);
  });
});

it("Permintaan Kontrol opens where a patient waits, and asks when nobody does", async () => {
  io.role = "central_cs";
  const load = () => page(import("../../src/app/(app)/jadwal/kontrol/page"));
  io.waits = { id: B2, n: 3 };
  await expect(load()).rejects.toThrow("read");
  expect(io.read).toEqual([B2]);
  io.waits = { id: B1, n: 0 };
  expect(asked(await load())).toBe(true);
});

it("Hari Ini does not offer a closed branch, and a clinic left with one open branch is not asked", async () => {
  io.role = "owner";
  const load = () => page(import("../../src/app/(app)/hari-ini/page"));
  io.branches = [named(B1, "Kemang"), { ...named(B2, "Menteng"), closedAt: new Date() }];
  await expect(load()).rejects.toThrow("read");
  expect(io.read).toEqual([B1]);
});

it("a shift named in the address needs no question", async () => {
  const { summaryIn } = await import("../../src/app/(app)/hari-ini/ringkasan/load");
  const db = { query: async () => { throw new Error("shift read"); } };
  await expect(summaryIn(db as never, "owner", null, { shift: FOREIGN })).rejects.toThrow("shift read");
  expect(await summaryIn(db as never, "owner", null, {})).toMatchObject({ kind: "choose", branches: [{ id: B1 }, { id: B2 }] });
});

describe("Jadwal Dokter", () => {
  const branch = (id: string, name: string) => ({ id, name, timezone: "Asia/Jakarta", today: "2026-12-25", closures: [], rostered: ["2026-12-25", "2026-12-26"], book: true, whatsapp: null, address: null });
  const doctor = (id: string, name: string, at: string, works: boolean) => ({ id, name, branches: [at], shifts: works ? [{ branch: at, date: "2026-12-25", starts: "08:00", ends: "14:00", kind: "work" }] : [] });
  const load = (q: Q = {}) => page(import("../../src/app/(app)/jadwal/dokter/page"), q);
  beforeEach(() => {
    io.role = "central_cs";
    io.doctors = { days: 2, branches: [branch(B1, "Kemang"), { ...branch(B2, "Menteng"), rostered: [] }], doctors: [doctor("d1", "dr. Ayu", B1, true), doctor("d2", "dr. Bima", B1, false), doctor("d3", "dr. Citra", B1, false), doctor("d4", "dr. Dewi", B2, false)] };
  });
  it("Per Dokter needs no branch; Per Cabang asks for one and opens the one of the address", async () => {
    expect(asked(await load())).toBe(false);
    const out = await load({ tampilan: "cabang" });
    expect(asked(out)).toBe(true);
    expect(choices(out, "/jadwal/dokter").map((u) => [u.searchParams.get("cabang"), u.searchParams.get("tampilan")])).toEqual([[B1, "cabang"], [B2, "cabang"]]);
    expect(asked(await load({ tampilan: "cabang", cabang: B1 }))).toBe(false);
    expect(asked(await load({ tampilan: "cabang", cabang: FOREIGN }))).toBe(true);
    io.active = B2;
    expect(asked(await load({ tampilan: "cabang" }))).toBe(false);
  });
  it("doctors without practice are one closed line with their number; hours nobody entered are a line of their own", async () => {
    const out = await load();
    expect(out.match(/<section[^>]*id="d-/g)).toHaveLength(1);
    const lines = [...out.matchAll(/<details[^>]*data-slot="disclosure"[^>]*>[\s\S]*?<\/details>/g)].map((m) => m[0]);
    expect(lines.map((x) => x.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())).toEqual([
      "Tidak praktik (2) dr. Bima Kemang · sampai Sab, 26 Des dr. Citra Kemang · sampai Sab, 26 Des", "Jadwal belum diisi (1) dr. Dewi Menteng"]);
    for (const x of lines) expect(x).not.toMatch(/^<details[^>]* open/);
  });
  it("a search that finds only such a doctor shows the line open", async () => {
    expect(await load({ cari: "bima" })).toMatch(/<details open=""[^>]*data-slot="disclosure"|<details[^>]*data-slot="disclosure"[^>]* open=""/);
  });
});
