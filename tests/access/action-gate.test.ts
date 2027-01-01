// Every exported Server Action and every route handler of the clinic app, called the way a browser may call them: with ids and text nobody checked.
// Without an open session (none, locked, no clinic left) none of them may reach the database; a form drawn for another clinic, role or branch
// (another tab switched) may not write. The list comes from the file tree, so a new action or handler is in it without anybody adding it.
// An action that refuses these values before it asks for the session proves only that; at least ASKED of them do reach the session.
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { discoverSurfaces } from "../isolation/surfaces";

const ROOT = join(import.meta.dirname, "../..");
const ID = "0198c0de-0000-7000-8000-00000000abcd";
const seen = vi.hoisted(() => ({ answer: null as unknown, asked: 0, touched: [] as string[] }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", async (real) => ({ ...(await real<object>()), revalidatePath: () => {}, revalidateTag: () => {}, refresh: () => {}, updateTag: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "app.klinik.test", origin: "http://app.klinik.test" }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }),
}));
vi.mock("../../src/modules/org/context/store", async (real) => {
  const touch = async (sql?: unknown) => {
    seen.touched.push(String((sql as { text?: string })?.text ?? sql ?? "connect").slice(0, 90));
    throw new Error("the database was reached");
  };
  return {
    ...(await real<object>()),
    requestContext: async () => (seen.asked++, seen.answer),
    sessionIsOf: async () => null,
    appPool: async () => ({ connect: () => touch(), query: touch }),
  };
});
vi.mock("../../src/db/rls/context", async (real) => ({
  ...(await real<object>()),
  withTenantContext: async () => { seen.touched.push("withTenantContext"); throw new Error("the database was reached"); },
}));
vi.mock("../../src/auth/instance", async (real) => ({
  ...(await real<object>()),
  getAuth: async () => ({ checkSession: async () => (seen.asked++, { gate: "anonymous" }), stepUp: async () => null, freshStepUp: async () => null, lock: async () => {}, unlock: async () => ({ ok: false }) }),
}));

const QUERY = `bulan=2026-01&tahun=2026&masa=2026-01&dokumen=retail&jenis=payments&dari=2026-01-01&sampai=2026-01-31&cabang=${ID}&item=${ID}&bagian=limbah`;
// A form that has an answer for every field: an id for what looks like one, the fields of the rendered context as another tab left them.
class AnyForm extends FormData {
  override get(k: string) {
    if (/[4-9]|\d\d/.test(k)) return null;
    if (k === "ctx_t" || k === "ctx_b") return ID;
    if (k === "ctx_r") return "cs";
    return super.get(k) ?? ID;
  }
  override getAll(k: string) { const v = this.get(k); return v === null ? [] : [v]; }
  override has(k: string) { return this.get(k) !== null; }
}
type Fn = (...a: unknown[]) => unknown;
const SHAPES: (() => unknown[])[] = [() => [new AnyForm()], () => [{}, new AnyForm()], () => [ID, {}, new AnyForm()], () => [ID, new AnyForm()], () => [ID, ID, ID, ID]];
const CLOSED = [{ kind: "redirect", to: "/masuk" }, { kind: "redirect", to: "/terkunci" }, { kind: "blocked", accountId: ID }];
const OPEN = { kind: "ok", accountId: ID, sessionId: "s", selection: {}, active: { clinic: { tenantId: "t", name: "Klinik Uji" }, clinics: [], branches: [], tenantWide: true,
  context: { tenantId: "t", staffId: ID, actingRole: "owner", activeBranchId: null } } };
// They take the token of a link and nothing else; the database decides on the token (tests/auth/link-token.test.ts).
const LINK = ["app/(auth)/undangan/actions viewInvitationAction", "app/(auth)/undangan/actions acceptAction"];
// Without the fields of a rendered page: they only read, or concern the caller alone, always in the context the session has now.
const NOW = [...LINK, "app/(app)/hari-ini/actions closingOpenAction", "app/(app)/kasir/product-add-action findProductAction", "app/(app)/lead/search-action leadHitsAction",
  "app/(app)/pemeriksaan/earlier-actions olderVisitsAction", "app/(app)/pemeriksaan/earlier-actions earlierVisitAction",
  "app/(app)/situs/alamat/actions checkSlugAction", "app/(auth)/masuk/after afterSignIn", "app/(auth)/masuk/dipulihkan/actions acknowledgeRecoveryAction", "components/patients/search-action patientSearchAction"];
const ASKED = 280;

const surfaces = discoverSurfaces(ROOT);
const load = async (file: string) => Object.entries((await import(join(ROOT, file))) as Record<string, unknown>).filter((x): x is [string, Fn] => typeof x[1] === "function");
beforeEach(() => { seen.asked = 0; seen.touched = []; });
afterEach(() => { vi.unstubAllEnvs(); });

describe("server actions", () => {
  const reached = { closed: [] as string[], stale: [] as string[], asked: 0 };
  beforeAll(async () => {
    for (const s of surfaces.filter((x) => x.kind === "action")) for (const [name, fn] of await load(s.file)) {
      const run = async (answers: unknown[]) => {
        seen.touched = [];
        for (seen.answer of answers) for (const args of SHAPES) await Promise.resolve().then(() => fn(...args())).catch(() => {}); // a redirect or a wrong shape: only the database counts
        return seen.touched.length > 0;
      };
      seen.asked = 0;
      if (await run(CLOSED)) reached.closed.push(`${s.id} ${name}`);
      if (seen.asked > 0) reached.asked++;
      if (await run([OPEN])) reached.stale.push(`${s.id} ${name}`);
    }
  });
  it("none reaches the database without an open session, except with the token of a link", () => {
    expect(reached.closed.sort()).toEqual([...LINK].sort());
    expect(reached.asked).toBeGreaterThan(ASKED);
  });
  it("none writes from a page that was drawn for another clinic, role or branch", () => {
    expect(reached.stale.sort()).toEqual([...NOW].sort());
  });
});

describe("route handlers of the clinic app", () => {
  const routes = surfaces.filter((s) => s.kind === "route" && s.id.endsWith("#route") && /^src\/app\/\((app|situs)\)\//.test(s.file));
  const ask = async (file: string, answer: unknown) => {
    seen.answer = answer;
    const out: number[] = [];
    for (const [method, fn] of await load(file)) {
      if (method !== "GET" && method !== "POST") continue;
      const body = method === "POST" ? new FormData() : undefined;
      const params = Promise.resolve(new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : k === "report" ? "penjualan" : k === "file" ? `${"a".repeat(64)}.jpg` : ID) }));
      const r = (await fn(new Request(`http://app.klinik.test/x?${QUERY}`, { method, body, headers: { host: "app.klinik.test", origin: "http://app.klinik.test" } }), { params })) as Response;
      out.push(r.status);
    }
    return out;
  };
  it("are all found", () => expect(routes.length).toBeGreaterThan(38));
  it.each(routes.map((r) => [r.id, r.file]))("%s answers no session, a locked one and one without a clinic with a refusal, before the database", async (id, file) => {
    if (id.startsWith("/saya/uji-kamera/")) vi.stubEnv("DEPLOY_ENV", "local"); // the camera test (DEC-438) is closed for everybody elsewhere: a 404 that asks for no session
    for (const c of CLOSED) for (const status of await ask(file, c)) expect(status).toBeGreaterThanOrEqual(400);
    expect(seen.touched).toEqual([]);
    expect(seen.asked).toBeGreaterThan(0);
  });
});
