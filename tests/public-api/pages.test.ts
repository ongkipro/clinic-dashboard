// Tautan Booking (the code a clinic pastes) and the actions of Sambungan API: what is refused before the database, a secret that is answered once and
// never stored, and a second press.
import { beforeEach, describe, expect, it, vi } from "vitest";

const requestContext = vi.hoisted(() => vi.fn());
const stale = vi.hoisted(() => vi.fn(() => false));
const D = vi.hoisted(() => ({ makeKey: vi.fn(), withdrawKey: vi.fn() }));
const command = vi.hoisted(() => vi.fn());
const proof = vi.hoisted(() => vi.fn());
const verify = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); }, unstable_rethrow: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext, appPool: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: stale }));
vi.mock("../../src/db/rls/context", async (real) => ({ ...(await real<object>()), withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/app/(app)/ruang/step-up", () => ({ roomProof: proof }));
vi.mock("../../src/auth/server", () => ({ verifyStepUp: verify }));
vi.mock("../../src/modules/public-api/keys", async (real) => ({ ...(await real<object>()), ...D }));
vi.mock("../../src/lib/command", async (real) => ({ ...(await real<object>()), runCommand: command }));
const { CommandError } = await import("../../src/lib/command");
const { KEY_RE } = await import("../../src/modules/public-api/keys");
const { buttonHtml, ownSiteLink } = await import("../../src/app/(app)/situs/tautan/snippets");
const { makeKeyAction, withdrawKeyAction } = await import("../../src/app/(app)/situs/sambungan-api/actions");

const ID = "00000000-0000-4000-8000-0000000000d1", KEY = "00000000-0000-4000-8000-0000000000e1";
const BASE: Record<string, string | string[]> = { key: KEY, id: ID, kind: "server", name: "Situs utama", scope: ["site:read", "bookings:write", "lain"], origins: "www.klinikanda.co.id/kontak\nhttps://klinikanda.co.id", until: "2027-03-01", totp_code: "123456" };
const form = (o: Record<string, string | string[]> = {}) => { const f = new FormData(); for (const [k, v] of Object.entries({ ...BASE, ...o })) for (const x of [v].flat()) f.append(k, x); return f; };
const as = (actingRole: string) => requestContext.mockResolvedValue({ kind: "ok", active: { context: { actingRole, tenantId: "t" } } });

beforeEach(() => {
  for (const m of [D.makeKey, D.withdrawKey, command, proof, verify]) m.mockReset();
  stale.mockReturnValue(false);
  as("owner"); proof.mockResolvedValue({}); verify.mockResolvedValue(true); D.makeKey.mockResolvedValue(ID); D.withdrawKey.mockResolvedValue(true);
  command.mockImplementation(async (_db: unknown, _c: unknown, fn: () => Promise<unknown>) => ({ ok: true, result: await fn(), replayed: false }));
});

describe("the code a clinic pastes into its own site", () => {
  it("is one link without script, frame or tracker, and cannot be broken out of", () => {
    const url = ownSiteLink("https://klinik-a.klinikmu.id", { treatment: "facial", branch: "pusat" });
    expect(url).toBe("https://klinik-a.klinikmu.id/booking?layanan=facial&cabang=pusat&sumber=web");
    for (const floating of [true, false]) {
      const html = buttonHtml(url, "#0a5c4a", floating);
      expect(html).toMatch(/^<a href="[^"]+" target="_blank" rel="noopener" style="[^"]+">Buat Janji<\/a>$/);
      expect(html).toContain("&amp;cabang=pusat");
      expect(html.includes("position:fixed")).toBe(floating);
    }
    expect(buttonHtml('https://x.test/"><script>', "#0a5c4a", false)).not.toMatch(/<script>/);
  });
});

describe("Buat Kunci", () => {
  it("answers the key once; the command keeps no part of it", async () => {
    const r = await makeKeyAction({}, form());
    expect(r).toMatchObject({ ok: expect.any(String), n: 1 });
    expect(r.secret).toMatch(KEY_RE.server);
    expect(D.makeKey.mock.calls[0][1]).toEqual({ kind: "server", name: "Situs utama", scopes: ["site:read", "bookings:write"], origins: ["https://www.klinikanda.co.id", "https://klinikanda.co.id"], until: "2027-03-01" });
    expect(JSON.stringify(command.mock.calls[0][1])).not.toContain(r.secret!.slice(4));
    expect(JSON.stringify(await command.mock.results[0].value)).not.toContain(r.secret!.slice(4));
  });
  it("a second press makes no second key and says that the first cannot be shown again", async () => {
    command.mockResolvedValue({ ok: true, result: { id: ID }, replayed: true });
    const r = await makeKeyAction({}, form());
    expect(r.secret).toBeUndefined();
    expect(r.error).toMatch(/hanya tampil sekali/);
    expect(D.makeKey).not.toHaveBeenCalled();
  });
  it.each<[Record<string, string | string[]>, RegExp]>([
    [{ kind: "lain" }, /tempat kunci/], [{ name: "ab" }, /nama kunci/], [{ scope: [] }, /satu izin/], [{ kind: "browser" }, /kunci server/], [{ origins: " " }, /satu sampai lima/],
    [{ origins: "http://klinikanda.co.id" }, /tidak bisa dipakai/], [{ until: "besok" }, /tanggal/], [{ key: "x" }, /kedaluwarsa/],
  ])("%o is refused before a code is spent", async (o, text) => {
    expect((await makeKeyAction({ n: 2 }, form(o)))).toEqual({ error: expect.stringMatching(text), n: 2 });
    expect(proof).not.toHaveBeenCalled();
    expect(D.makeKey).not.toHaveBeenCalled();
  });
  it("needs the authenticator, twice checked, and the right role on a fresh page", async () => {
    proof.mockResolvedValue(null);
    expect((await makeKeyAction({}, form())).error).toMatch(/autentikator/);
    proof.mockResolvedValue({}); verify.mockResolvedValue(false);
    expect((await makeKeyAction({}, form())).error).toMatch(/autentikator/);
    as("marketing");
    expect((await makeKeyAction({}, form())).error).toMatch(/Owner dan Admin Pusat/);
    as("owner"); stale.mockReturnValue(true);
    expect((await makeKeyAction({}, form())).error).toBe("stale");
    expect(D.makeKey).not.toHaveBeenCalled();
  });
  it.each([["ERR_GATE_CLOSED: api_off", /belum dibuka/], ["ERR_GATE_CLOSED: human_check", /belum disiapkan/], ["ERR_LIMIT_REACHED: keys", /lima kunci/], ["ERR_INVALID_INPUT: until", /satu tahun/]])("%s is said in words", async (m, text) => {
    command.mockImplementation(async (_db: unknown, _c: unknown, fn: () => Promise<unknown>) => fn());
    D.makeKey.mockRejectedValue(new Error(m));
    expect(await makeKeyAction({ n: 1 }, form())).toEqual({ error: expect.stringMatching(text), n: 2 });
  });
  it("a refused code or a press still running keeps the form's key: the key of a lost answer must be found again, not made twice", async () => {
    verify.mockResolvedValue(false);
    expect((await makeKeyAction({ n: 1 }, form())).n).toBe(1);
    verify.mockResolvedValue(true);
    command.mockRejectedValue(new CommandError("ERR_IDEMPOTENCY_CONFLICT"));
    expect((await makeKeyAction({ n: 1 }, form())).n).toBe(1);
  });
  it("an outcome nobody knows keeps the form's key", async () => {
    command.mockRejectedValue(new Error("Connection terminated unexpectedly"));
    expect(await makeKeyAction({ n: 1 }, form())).toEqual({ error: expect.stringMatching(/Belum pasti/), n: 1 });
  });
});

describe("Cabut Kunci", () => {
  it("asks for no code; a foreign key and another role are refused", async () => {
    expect((await withdrawKeyAction({}, form())).ok).toBe("Kunci dicabut.");
    expect(proof).not.toHaveBeenCalled();
    D.withdrawKey.mockRejectedValue(new Error("ERR_NOT_FOUND: key"));
    expect((await withdrawKeyAction({}, form())).error).toMatch(/tidak ditemukan/);
    as("marketing"); D.withdrawKey.mockClear();
    expect((await withdrawKeyAction({}, form())).error).toMatch(/Owner dan Admin Pusat/);
    expect((await withdrawKeyAction({}, form({ id: "x" }))).error).toBeTruthy();
    expect(D.withdrawKey).not.toHaveBeenCalled();
  });
});
