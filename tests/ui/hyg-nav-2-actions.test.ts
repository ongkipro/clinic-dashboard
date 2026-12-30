// HYG-NAV-2 r2 (Panel 2 r1 review dde6632e) — the server-action entry points and two render paths, with the request context and the
// database replaced by fakes (no PostgreSQL; database authority and isolation are tests/isolation/cases/hyg-nav-2.cases.ts):
// - P1 depot writers: the action refuses admin_pusat (which the database would admit for depot_create) and every non PH / PU role
//   before any SQL; PH and PU reach the command.
// - HYG-009: gabung (merge, unmerge), paket (sharing) and depot (create, move) refuse a mismatched or missing rendered context, no SQL.
// - P1 SharingForm: the idempotency key is per mount of the keyed form (a completed attempt gets a fresh key; enable → disable → enable).
// - P2 gabung ?ok=: only the literal codes render a notice; __proto__, constructor, unknown and repeated values render nothing.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ ctx: null as unknown, sql: [] as string[], args: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.ctx, appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", () => ({
  withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => Promise<unknown>) =>
    fn({ query: async (sql: string, args?: unknown[]) => { io.sql.push(sql); io.args.push(args); return { rows: [] }; } }),
}));

const T = "00000000-0000-4000-8000-000000000001";
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ctx = (role: string, branch?: string) => ({ kind: "ok", accountId: "a", sessionId: "s", selection: {},
  active: { context: { tenantId: T, actingRole: role, staffId: U(21), activeBranchId: branch }, clinic: { tenantId: T, name: "Klinik" }, clinics: [], roles: [role], branches: [], staffName: "S", tenantWide: !branch } });
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const rendered = (role: string, branch = "") => ({ ctx_t: T, ctx_r: role, ctx_b: branch });
const stale = (role: string, branch: string) => [
  ["tenant", { ctx_t: U(2), ctx_r: role, ctx_b: branch }], ["role", { ctx_t: T, ctx_r: "manager", ctx_b: branch }],
  ["branch", { ctx_t: T, ctx_r: role, ctx_b: "b-lain" }], ["missing", {}],
] as const;
beforeEach(() => { io.sql = []; vi.stubEnv("DEPLOY_ENV", "local"); });

describe("Gudang & Depot actions — PH / PU only, before any command (review r1 P1)", () => {
  const create = { name: "Apotek Baru", kind: "apotek", branch: "", key: U(41) };
  const move = { from: U(51), to: U(52), batch: U(53), quantity: "1", key: U(42) };
  it("admin_pusat (admitted by depot_create in the database) and other non-writer roles are refused with no SQL", async () => {
    const { createDepotAction, moveAction } = await import("../../src/app/(app)/stok/depot/actions");
    for (const role of ["admin_pusat", "owner", "manager", "fo_cashier", "finance"]) {
      const b = ["manager", "fo_cashier"].includes(role) ? "b1" : "";
      io.ctx = ctx(role, b || undefined);
      io.sql = [];
      // a refusal before the database call keeps n, so the form keeps its key (HYG-AUDIT-96, the HYG-AUDIT-95 rule)
      expect(await createDepotAction({}, form({ ...create, ...rendered(role, b) })), role).toEqual({ error: "Peran Anda tidak dapat mengubah depot.", n: 0 });
      expect(await moveAction({}, form({ ...move, ...rendered(role, b) })), role).toEqual({ error: "Peran Anda tidak dapat mengubah depot.", n: 0 });
      expect(io.sql, role).toEqual([]);
    }
  });
  it("a treatment-room depot is created with its room; another kind never carries one, and a made-up room is refused (d-start)", async () => {
    const { createDepotAction } = await import("../../src/app/(app)/stok/depot/actions");
    io.ctx = ctx("pharmacist", "b1");
    const sent = async (over: Record<string, string>) => { io.sql = []; io.args = []; const r = await createDepotAction({}, form({ ...create, ...over, ...rendered("pharmacist", "b1") })); return { r, args: JSON.stringify(io.args) }; };
    expect((await sent({ kind: "ruang", room: "ruang satu" })).r.error).toBe("Pilih ruang tindakan dari daftar.");
    expect(io.sql).toEqual([]);
    // the command sends a fingerprint of what it was asked: the room counts for a treatment-room depot only
    expect((await sent({ kind: "ruang", room: U(61) })).args).not.toBe((await sent({ kind: "ruang" })).args);
    expect((await sent({ kind: "apotek", room: U(61) })).args).toBe((await sent({ kind: "apotek" })).args);
  });
  it("pharmacist and purchasing reach the depot commands", async () => {
    const { createDepotAction, moveAction } = await import("../../src/app/(app)/stok/depot/actions");
    for (const [role, b] of [["pharmacist", "b1"], ["purchasing", ""]] as const) {
      io.ctx = ctx(role, b || undefined);
      io.sql = [];
      const c = await createDepotAction({}, form({ ...create, ...rendered(role, b) }));
      expect(c.error, role).not.toBe("Peran Anda tidak dapat mengubah depot.");
      const m = await moveAction({}, form({ ...move, ...rendered(role, b) }));
      expect(m.error, role).not.toBe("Peran Anda tidak dapat mengubah depot.");
      expect(io.sql.length, role).toBeGreaterThan(0);
    }
  });
});

describe("HYG-009 B2-1: a form rendered in another context (or without one) is refused before any SQL", () => {
  it("depot (create, move), paket (sharing), gabung (merge, unmerge)", async () => {
    const { STALE_CONTEXT } = await import("../../src/modules/org/context/context");
    const depot = await import("../../src/app/(app)/stok/depot/actions");
    const paket = await import("../../src/app/(app)/layanan/paket/actions");
    const gabung = await import("../../src/app/(app)/pasien/gabung/actions");
    const batal = await import("../../src/app/(app)/pasien/gabung/batal/[id]/actions");
    const calls: [string, string, string | undefined, (c: Record<string, string>) => Promise<{ error?: string }>][] = [
      ["depot create", "pharmacist", "b1", (c) => depot.createDepotAction({}, form({ name: "Apotek Baru", kind: "apotek", branch: "", key: U(41), ...c }))],
      ["depot move", "pharmacist", "b1", (c) => depot.moveAction({}, form({ from: U(51), to: U(52), batch: U(53), quantity: "1", key: U(42), ...c }))],
      ["paket sharing", "owner", undefined, (c) => paket.sharingAction({}, form({ item: U(61), key: U(43), enabled: "1", reason: "Keluarga inti", ...c }))],
      ["paket sale", "owner", undefined, (c) => paket.saleAction({}, form({ item: U(61), key: U(46), on: "0", reason: "Diganti paket baru", ...c }))],
      ["gabung merge", "records_officer", "b1", (c) => gabung.mergeAction({}, form({ pair_a: U(71), pair_b: U(72), survivor: U(71), reason: "Data ganda pendaftaran", key: U(44), ...c }))],
      ["gabung unmerge", "records_officer", "b1", (c) => batal.undoAction({}, form({ merge: U(73), reason: "Ternyata pasien berbeda", key: U(45), do: "batal", ...c }))],
    ];
    for (const [what, role, branch, call] of calls) {
      io.ctx = ctx(role, branch);
      for (const [v, c] of stale(role, branch ?? "")) {
        io.sql = [];
        expect((await call(c)).error, `${what} ${v}`).toBe(STALE_CONTEXT);
        expect(io.sql, `${what} ${v}`).toEqual([]);
      }
    }
  });
});

describe("Gabung: a refusal gives back what was chosen, so the record to keep never turns back to Pasien A", () => {
  it("merge returns the survivor and the reason, the undo the reason and the answers", async () => {
    const gabung = await import("../../src/app/(app)/pasien/gabung/actions");
    const batal = await import("../../src/app/(app)/pasien/gabung/batal/[id]/actions");
    io.ctx = ctx("records_officer", "b1");
    const c = rendered("records_officer", "b1");
    const merge = await gabung.mergeAction({}, form({ pair_a: U(71), pair_b: U(72), survivor: U(72), reason: "singkat", key: U(44), ...c }));
    expect(merge).toMatchObject({ survivor: U(72), reason: "singkat", n: 0 });
    expect(merge.error).toBeTruthy();
    const undo = await batal.undoAction({}, form({ merge: U(73), reason: "singkat", key: U(45), do: "batal", row: `visit:${U(74)}`, [`who:visit:${U(74)}`]: "merged", ...c }));
    expect(undo).toMatchObject({ reason: "singkat", answers: { [`visit:${U(74)}`]: "merged" }, n: 0 });
    expect(undo.error).toBeTruthy();
    expect(io.sql).toEqual([]);
  });
});

describe("SharingForm: a fresh idempotency key per completed attempt (review r1 P1)", () => {
  it("the key input is inside the keyed form (remounted on each completed attempt), never held by the outer component", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(import.meta.dirname, "../../src/app/(app)/layanan/paket/forms.tsx"), "utf8");
    const outer = src.slice(src.indexOf("export function SharingForm"));
    expect(outer).not.toMatch(/useState\(\(\) => crypto\.randomUUID\(\)\)/);
    expect(outer).toMatch(/<form action=\{act\} key=\{`s\$\{s\.n \?\? 0\}`\}[^>]*>\s*<ContextFields ctx=\{ctx\} \/><Key \/>/);
    expect(src).toContain("components/ui/form-key\"");
  });
  it("two mounts of the key field draw two different keys (what a completed attempt's remount does); enable → disable → enable runs in the browser flow", async () => {
    const React = await import("react");
    const { Key } = await import("../../src/components/ui/form-key");
    const v = (h: string) => /value="([^"]+)"/.exec(h)![1];
    expect(v(renderToStaticMarkup(React.createElement(Key)))).not.toBe(v(renderToStaticMarkup(React.createElement(Key))));
  });
});

describe("SaleForm and saleAction: stop/resume package sale", () => {
  it("stale context makes no SQL and keeps n; short reason gives sentence, keeps n and returns values.reason", async () => {
    const { STALE_CONTEXT } = await import("../../src/modules/org/context/context");
    const { saleAction } = await import("../../src/app/(app)/layanan/paket/actions");
    io.ctx = ctx("owner");
    io.sql = [];
    const badCtx = await saleAction({ n: 3 }, form({ item: U(61), key: U(46), on: "0", reason: "Diganti paket baru", ctx_t: U(2), ctx_r: "owner", ctx_b: "" }));
    expect(badCtx).toEqual({ error: STALE_CONTEXT, n: 3, values: { reason: "Diganti paket baru" } });
    expect(io.sql).toEqual([]);
    const shortReason = await saleAction({ n: 3 }, form({ item: U(61), key: U(46), on: "0", reason: "ab", ...rendered("owner") }));
    expect(shortReason).toEqual({ error: "Tulis alasan, 3 sampai 200 huruf.", n: 3, values: { reason: "ab" } });
    expect(io.sql).toEqual([]);
  });

  it("renders SaleForm for both states with the Indonesian button label and no English text", async () => {
    const React = await import("react");
    const { SaleForm } = await import("../../src/app/(app)/layanan/paket/forms");
    const rc = { t: T, r: "owner", b: "" };
    const stopHtml = renderToStaticMarkup(React.createElement(SaleForm, { ctx: rc, item: U(61), name: "Paket Cerah", onSale: true }));
    const resumeHtml = renderToStaticMarkup(React.createElement(SaleForm, { ctx: rc, item: U(61), name: "Paket Cerah", onSale: false }));
    expect(stopHtml).toContain("Hentikan Penjualan");
    expect(stopHtml).not.toContain("Jual Lagi");
    expect(resumeHtml).toContain("Jual Lagi");
    expect(resumeHtml).not.toContain("Hentikan Penjualan");
    const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    for (const shown of [text(stopHtml), text(resumeHtml)]) {
      expect(shown).not.toMatch(/\b(stop|resume|sale|package|save|cancel|reason|active|inactive)\b/i);
    }
  });
});

describe("Gabung ?ok=: literal codes only (review r1 P2)", () => {
  it("merged renders its notice; __proto__, constructor, toString, unknown and repeated values render nothing", async () => {
    io.ctx = ctx("records_officer", "b1");
    const page = (await import("../../src/app/(app)/pasien/gabung/page")).default;
    const body = async (ok: unknown) => {
      const el = page({ searchParams: Promise.resolve({ ok } as never) }) as { props: { children: { type: (p: unknown) => Promise<unknown>; props: unknown } } };
      const b = el.props.children;
      return renderToStaticMarkup((await b.type(b.props)) as never);
    };
    expect(await body("merged")).toContain("Data pasien digabung.");
    for (const bad of ["unmerged", "__proto__", "constructor", "toString", "hasOwnProperty", "x", ["merged", "merged"]]) {
      const out = await body(bad);
      expect(out, String(bad)).not.toContain('role="status" class="m-0 rounded');
      expect(out, String(bad)).not.toMatch(/Data pasien digabung\.|Penggabungan dibatalkan\./);
    }
  });
});
