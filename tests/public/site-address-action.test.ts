// Alamat Situs actions and words: a refusal says why and gives a new key, an unknown outcome keeps the key so that the retry is the same request.
import { beforeEach, describe, expect, it, vi } from "vitest";

const requestContext = vi.hoisted(() => vi.fn());
const stale = vi.hoisted(() => vi.fn(() => false));
const D = vi.hoisted(() => ({ addDomain: vi.fn(), checkDomainNow: vi.fn(), checkSlug: vi.fn(), removeDomain: vi.fn(), setMainDomain: vi.fn(), setSlug: vi.fn() }));
const command = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext, appPool: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: stale }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/public-site/domains/db", () => D);
vi.mock("../../src/lib/command", async (real) => ({ ...(await real<object>()), runCommand: command }));
const { CommandError } = await import("../../src/lib/command");
const A = await import("../../src/app/(app)/situs/alamat/actions");

const ID = "00000000-0000-4000-8000-0000000000d1", KEY = "00000000-0000-4000-8000-0000000000e1";
const form = (o: Record<string, string> = {}) => { const f = new FormData(); for (const [k, v] of Object.entries({ key: KEY, id: ID, domain: "klinikanda.co.id", shape: "www", ...o })) f.set(k, v); return f; };

beforeEach(() => {
  vi.unstubAllEnvs();
  for (const m of [...Object.values(D), command]) m.mockReset();
  stale.mockReturnValue(false);
  requestContext.mockResolvedValue({ kind: "ok", active: { context: { actingRole: "owner", tenantId: "t" } } });
  // As lib/command: a CommandError is a stored answer, anything else is thrown on.
  command.mockImplementation(async (_db: unknown, _c: unknown, fn: () => Promise<unknown>) => {
    try { return { ok: true, result: await fn() }; } catch (e) { if (e instanceof CommandError) return { ok: false, error: e }; throw e; }
  });
});

describe("Alamat Situs actions", () => {
  it("adds a domain with the form's key; what a person pastes is cleaned", async () => {
    D.addDomain.mockResolvedValue({ ids: [ID] });
    const r = await A.addDomainAction({}, form({ domain: "https://www.KlinikAnda.co.id/", main: "on" }));
    expect(r).toMatchObject({ ok: expect.stringContaining("klinikanda.co.id"), n: 1 });
    expect(command.mock.calls[0][1]).toEqual({ command: "site_domain_add", key: KEY, body: { domain: "klinikanda.co.id", shape: "www", main: true } });
    expect(D.addDomain.mock.calls[0].slice(1)).toEqual(["klinikanda.co.id", "www", true]);
  });
  it.each([["bukan domain", "www"], ["dr@klinik.com", "www"], ["klinikanda.co.id", "lain"]])("%s with %s is refused before the database", async (domain, shape) => {
    expect((await A.addDomainAction({}, form({ domain, shape }))).error).toBeTruthy();
    expect(D.addDomain).not.toHaveBeenCalled();
  });
  it("our own names are not a clinic's domain", async () => {
    for (const domain of ["klinik-a.klinikmu.id", "klinikmu.id"]) {
      vi.stubEnv("CLINIC_SITE_DOMAIN", "klinikmu.id");
      expect((await A.addDomainAction({}, form({ domain }))).error, domain).toMatch(/belum benar/);
    }
    expect(D.addDomain).not.toHaveBeenCalled();
  });
  it.each([["ERR_DOMAIN_TAKEN", /klinik lain/], ["ERR_DOMAIN_SITE", /Terbitkan situs/], ["ERR_DOMAIN_LIMIT", /dua domain/], ["ERR_FORBIDDEN", /Owner dan Admin Pusat/]])("%s says why and gives a new key", async (code, text) => {
    D.addDomain.mockRejectedValue(new Error(`${code}: x`));
    const r = await A.addDomainAction({ n: 3 }, form());
    expect(r.error).toMatch(text);
    expect(r.n).toBe(4);
  });
  it("an outcome nobody knows keeps the key", async () => {
    D.removeDomain.mockRejectedValue(new Error("Connection terminated unexpectedly"));
    expect(await A.removeDomainAction({ n: 2 }, form())).toEqual({ error: expect.stringMatching(/Belum pasti/), n: 2 });
  });
  it("a stale page, a missing key and a foreign id never reach the database", async () => {
    stale.mockReturnValue(true);
    expect((await A.setMainAction({}, form())).error).toBe("stale");
    stale.mockReturnValue(false);
    expect((await A.setMainAction({}, form({ key: "" }))).error).toMatch(/kedaluwarsa/);
    expect((await A.checkDomainAction({}, form({ id: "x" }))).error).toMatch(/sudah dilepas/);
    for (const m of Object.values(D)) expect(m).not.toHaveBeenCalled();
  });
  it("back to the subdomain is said by name, never by an empty id", async () => {
    D.setMainDomain.mockResolvedValue("sub");
    expect((await A.setMainAction({}, form({ id: "sub" }))).ok).toMatch(/alamat KlinikMu/);
    expect(D.setMainDomain.mock.calls[0][1]).toBeNull();
    expect((await A.setMainAction({}, form({ id: "" }))).error).toBeTruthy();
  });
  it("the live check answers null when it cannot tell, and never for a caller without a session", async () => {
    D.checkSlug.mockResolvedValueOnce("taken").mockRejectedValueOnce(new Error("down"));
    expect(await A.checkSlugAction("klinik-a")).toBe("taken");
    expect(await A.checkSlugAction("klinik-a")).toBeNull();
    requestContext.mockResolvedValue({ kind: "redirect", to: "/masuk" });
    expect(await A.checkSlugAction("klinik-a")).toBeNull();
    expect(D.checkSlug).toHaveBeenCalledTimes(2);
  });
});
