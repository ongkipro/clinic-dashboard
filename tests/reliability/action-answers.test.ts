// What a form gets when the database is gone in the middle of a save. The action answers (an error that is thrown puts the error page where the
// typed text was), and the form keeps its key, because the save may be stored: a second press with a new key would save it twice.
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { PoolBusyError } from "../../src/db/rls/share";
import { BUSY, NOT_READ, UNSURE, unsure } from "../../src/lib/unsure";
import { nAfter } from "../../src/modules/retry";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
const io = vi.hoisted(() => ({ error: new Error("connection lost") as Error }));
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => ({ kind: "ok", accountId: "a", sessionId: "s", active: { context: { tenantId: "00000000-0000-4000-8000-000000000001", staffId: "00000000-0000-4000-8000-000000000003", actingRole: "owner", activeBranchId: "00000000-0000-4000-8000-000000000002" } } }),
  appPool: async () => { throw io.error; },
}));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({ checkSession: async () => ({ gate: "ok", userId: "a" }) }) }));

const CTX = { ctx_t: U(1), ctx_r: "owner", ctx_b: U(2) };
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ ...CTX, key: U(9), ...o })) f.append(k, v); return f; };
type S = { n?: number; error?: string };
const run = async (load: () => Promise<Record<string, unknown>>, name: string, o: Record<string, string>) => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  return ((await load())[name] as (p: S, f: FormData) => Promise<S>)({ n: 4 }, fd(o));
};

describe("the connection to the database breaks", () => {
  const KEPT: [string, () => Promise<Record<string, unknown>>, string, Record<string, string>][] = [
    ["Panggil", () => import("../../src/app/(app)/antrean/actions"), "callAction", { ticket: U(5), room: U(6) }],
    ["Pasien Datang", () => import("../../src/app/(app)/hari-ini/actions"), "checkInAction", { id: U(5) }],
    ["Berbagi Paket", () => import("../../src/app/(app)/layanan/paket/actions"), "sharingAction", { item: U(5), reason: "Alasan uji", enabled: "1" }],
    ["Hentikan Penjualan", () => import("../../src/app/(app)/layanan/paket/actions"), "saleAction", { item: U(5), reason: "Alasan uji", on: "0" }],
    ["Hapus Segmen", () => import("../../src/app/(app)/pasien/_components/actions"), "deleteSegmentAction", { id: U(5) }],
    ["Tarik Persetujuan", () => import("../../src/app/(app)/pasien/[id]/actions"), "withdrawAction", { patient: U(5), consent: U(6), channel: "in_person", reason: "Alasan uji" }],
    ["Mulai Pendampingan", () => import("../../src/app/(app)/pendampingan/actions"), "openAction", { visit: U(5) }],
    ["Peta kode SATUSEHAT", () => import("../../src/app/(app)/satusehat/actions"), "codeMapAction", { item: U(5), code: "86.3", display: "Tindakan uji" }],
  ];
  it.each(KEPT)("%s: an answer, and the same key", async (_n, load, name, o) => {
    expect(await run(load, name, o)).toMatchObject({ error: expect.stringMatching(/belum/i), n: 4 });
  });
  const ANSWERED: [string, () => Promise<Record<string, unknown>>, string, Record<string, string>][] = [
    ["Undang Staf", () => import("../../src/modules/org/staff/actions"), "inviteAction", { email: "uji@klinik-sintetis.test", name: "Staf Uji", roles: "admin_pusat" }],
    ["Ubah Peran", () => import("../../src/modules/org/staff/actions"), "assignRoleAction", { staff: U(5), role: "admin_pusat" }],
    ["Batalkan harga", () => import("../../src/app/(app)/katalog/harga-cabang/actions"), "cancelPriceAction", { id: U(5), item: U(6) }],
    ["Tarik ajuan katalog", () => import("../../src/app/(app)/katalog/actions"), "withdrawAction", { approval: U(5), item: U(6) }],
    ["Tarik ajuan layanan", () => import("../../src/app/(app)/layanan/actions"), "withdrawServiceAction", { approval: U(5), item: U(6) }],
    ["Tarik usulan pengaturan", () => import("../../src/app/(app)/pengaturan/actions"), "withdrawAction", { approval: U(5) }],
    ["Jawab penunjukan Owner", () => import("../../src/modules/org/roles/actions"), "answerOwnerGrantAction", { id: U(5), answer: "terima" }],
    ["Ganti cabang", () => import("../../src/modules/org/context/actions"), "switchAction", { kind: "branch", value: U(7) }],
    ["Terima undangan", () => import("../../src/app/(auth)/undangan/actions"), "acceptSignedInAction", { token: "a".repeat(43) }],
  ];
  it.each(ANSWERED)("%s: answers in the form", async (_n, load, name, o) => {
    expect((await run(load, name, o)).error).toMatch(/belum/i);
  });
});

describe("no connection in time (POOL_BUSY)", () => {
  const busy = (nothingSaved: boolean) => Object.assign(new PoolBusyError(), { nothingSaved });
  const call = async (e: Error) => {
    io.error = e;
    try { return await run(() => import("../../src/app/(app)/antrean/actions"), "callAction", { ticket: U(5), room: U(6) }); } finally { io.error = new Error("connection lost"); }
  };
  it("nothing was stored: the form says so and keeps its key", async () => {
    expect(await call(busy(true))).toMatchObject({ error: "Sistem sedang ramai. Belum ada yang tersimpan. Coba lagi.", n: 4 });
  });
  it("something may be stored: the words of before, and the same key", async () => {
    const before = await call(new Error("connection lost"));
    expect(await call(busy(false))).toEqual(before);
    expect(before).toMatchObject({ error: expect.not.stringContaining("Belum ada yang tersimpan"), n: 4 });
  });
  it("a search had nothing to store: its own words", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(unsure("uji", busy(true), NOT_READ)).toBe(NOT_READ);
    expect(unsure("uji", busy(true))).toBe(BUSY);
    expect(unsure("uji", null)).toBe(UNSURE);
  });
  it("is no refusal: the key of the form stays", () => {
    expect(nAfter({ n: 4 }, busy(true))).toBe(4);
  });
});

it("no server action lets a database error out of its form", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => `src/${f}`).filter((f) => /^["']use server["']/m.test(readFileSync(f, "utf8")));
  expect(files.length).toBeGreaterThan(80);
  const out: string[] = [];
  for (const f of files) {
    const sf = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true);
    const at = (n: ts.Node) => `${f}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    // caught: inside try, or a call followed by .catch; what runs inside a transaction may throw, the call around it is judged
    const walk = (n: ts.Node, caught: boolean, inTx: boolean): void => {
      if (ts.isTryStatement(n)) { walk(n.tryBlock, true, inTx); if (n.catchClause) walk(n.catchClause, false, inTx); return; }
      if (ts.isCatchClause(n) && !inTx) {
        const last = n.block.statements.at(-1);
        if (last && ts.isThrowStatement(last) && last.expression.getText() === n.variableDeclaration?.name.getText()) out.push(at(last));
      }
      if (ts.isCallExpression(n)) {
        if (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "catch") return ts.forEachChild(n, (c) => walk(c, true, inTx));
        const tx = n.expression.getText() === "withTenantContext";
        if (tx && !caught) out.push(at(n));
        if (tx || /^(write|run|inContext|send|keyed)$/.test(n.expression.getText())) return ts.forEachChild(n, (c) => walk(c, caught, true));
      }
      ts.forEachChild(n, (c) => walk(c, caught, inTx));
    };
    walk(sf, false, false);
  }
  const bare = out.map((x) => x.replace(/:\d+$/, ""));
  expect(bare.sort()).toEqual([
    "src/app/(app)/antrean/actions.ts", // bookingToday: its one caller has the .catch
    "src/app/(auth)/masuk/after.ts", // goOn (way.ts) catches: the sign-in is done, the start page asks again
    "src/app/(auth)/masuk/dipulihkan/actions.ts", // one button, nothing typed
    "src/modules/org/staff/actions.ts", // inContext: its callers answer (roleCall, inviteAction, leftBehindNote)
  ]);
});

it("a key that was already used with other values is not a known answer: the form keeps it (kasir/retry.ts)", () => {
  // "not a CommandError -> keep n" lets ERR_IDEMPOTENCY_CONFLICT through as a refusal: a new key, and the next press stores a second time
  const files = readdirSync("src/app", { recursive: true, encoding: "utf8" }).filter((f) => /actions\.ts$/.test(f)).map((f) => `src/app/${f}`);
  const own = files.filter((f) => [...readFileSync(f, "utf8").matchAll(/if \(!\(e instanceof CommandError[^\n]*\bn: \(?(?:p|prev)\.n[^\n]*\n([^]{0,300})/g)].some(([, next]) => !next.includes("nAfter(")));
  expect(own).toEqual([]);
});
