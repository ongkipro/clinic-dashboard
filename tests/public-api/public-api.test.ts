// The public API of a clinic (0431, src/modules/public-api) on real PostgreSQL: keys, scopes, origins, limits, reading, the three booking steps, what the
// vendor may do, and the contract src/modules/public-api/openapi.json, which is checked in both directions and against every answer of this file.
import { randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import openapi from "../../src/modules/public-api/openapi.json";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { hostConfigFromEnv, resolveRequest } from "../../src/lib/hosts";
import { assignBranch, assignRole, createMembership } from "../../src/modules/org/identity";
import { handlePublicApi, OPERATIONS } from "../../src/modules/public-api/handler";
import * as K from "../../src/modules/public-api/keys";
import { originOf, type Scope } from "../../src/modules/public-api/labels";
import { approvePublicWebReview, getPublicWebReviewSource, publishPublicSite, savePublicWebField, saveSiteSettings, unpublishPublicSite } from "../../src/modules/public-site";
import { type PublicBookingOtpPort, sha256Hex } from "../../src/modules/public-site/booking/db";
import { grantDoctorListingConsent, withdrawDoctorListingConsent } from "../../src/modules/public-site/doctors/db";
import { bootstrapVendor, createVendorStaff } from "../../src/modules/vendor/staff/staff";
import type { IsolationEnv } from "../isolation/case";
import { ensureBookableSeed } from "../isolation/cases/public-booking.cases";
import { asSitusOwner } from "../isolation/cases/situs.cases";
import { createHarness, type Harness, testPool } from "../rls/harness";

const IP = "203.0.113.10", SITE = "https://www.klinik-a.test", ENV = { DEPLOY_ENV: "local", PUBLIC_BOOKING_HMAC_SECRET: "h".repeat(40) };
const READ: Scope[] = ["site:read", "slots:read"], WRITE: Scope[] = [...READ, "bookings:write"];
let h: Harness, app: pg.Pool, desk: pg.Pool, owner: pg.Pool, iso: IsolationEnv;
let n = 0;
type Seed = Awaited<ReturnType<typeof ensureBookableSeed>>;
type Clinic = Seed & { tenantId: string; branchId: string };
type Person = { token: string; ip: string; acc: string };
let A: Clinic, B: Clinic, po: Person, sup: Person, aud: Person;
const sent: { to: string; code: string }[] = [];
const port: PublicBookingOtpPort = { sendOtp: async (m) => void sent.push({ to: m.phoneE164, code: m.otpCode }) };

const inYear = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const flag = (c: Clinic, on: boolean) => h.admin.query(
  `insert into tenant_feature_flags (tenant_id, flag_key, enabled, decision_ref, approved_by) values ($1, 'public_api', $2, 'DEC-900', $3) on conflict (tenant_id, flag_key) do update set enabled = $2`, [c.tenantId, on, po.acc]);
async function clinic(): Promise<Clinic> {
  const k = ++n;
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Klinik Api ${k}`]);
  const branchId = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [tenantId, `api${k}`, `Cabang Api ${k}`])).rows[0].id as string;
  return { ...(await ensureBookableSeed(iso, tenantId, branchId)), tenantId, branchId };
}
async function newKey(c: Clinic, kind: "browser" | "server", o: { scopes?: Scope[]; origins?: string[]; until?: string } = {}) {
  const secret = K.newSecret(kind);
  const id = await asSitusOwner(iso, c.tenantId, (db) => K.makeKey(db as pg.PoolClient, { kind, name: "Situs utama", scopes: o.scopes ?? (kind === "server" ? WRITE : READ), origins: o.origins ?? [SITE], until: o.until ?? inYear(90) }, secret));
  return { id, secret, kind };
}
type Key = { secret: string; kind: "browser" | "server" };
type Answer = { status: number; body: Record<string, any>; headers: Headers }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(k: Key | null, method: "GET" | "POST" | "OPTIONS", path: string, o: { body?: unknown; idem?: string; origin?: string | null; ip?: string; env?: Record<string, string>; headers?: Record<string, string>; port?: PublicBookingOtpPort } = {}): Promise<Answer> {
  const url = new URL(`https://booking.test/api/v1/public/clinic${path}`);
  const headers = new Headers({ "x-real-ip": o.ip ?? `198.51.100.${++n % 250}`, ...o.headers });
  if (k) headers.set(k.kind === "browser" ? "x-klinik-key" : "authorization", k.kind === "browser" ? k.secret : `Bearer ${k.secret}`);
  const origin = o.origin === undefined ? (k?.kind === "browser" ? SITE : null) : o.origin;
  if (origin) headers.set("origin", origin);
  if (o.idem) headers.set("idempotency-key", o.idem);
  if (o.body !== undefined) headers.set("content-type", "application/json");
  const request = new Request(url, { method, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) });
  const parts = url.pathname.replace("/api/v1/public/clinic", "").split("/").filter(Boolean);
  const r = await handlePublicApi(request, parts, app, { env: { ...ENV, ...o.env }, otpPort: o.port ?? port });
  const text = await r.text();
  const out = { status: r.status, body: text ? JSON.parse(text) : {}, headers: r.headers };
  if (method !== "OPTIONS") conforms(method, parts, out);
  return out;
}

// ── The contract: the part of JSON Schema that openapi.json uses ─────────────────────────────────────────────────────────────────────
type Schema = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const doc = openapi as unknown as Schema;
const deref = (s: Schema): Schema => (s.$ref ? (s.$ref as string).slice(2).split("/").reduce((o, k) => o[k], doc) : s);
const typeOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
function faults(raw: Schema, v: unknown, at = "$"): string[] {
  const s = deref(raw);
  if (s.oneOf) return s.oneOf.filter((x: Schema) => faults(x, v, at).length === 0).length === 1 ? [] : [`${at}: not exactly one of`];
  if ("const" in s) return v === s.const ? [] : [`${at}: const`];
  if (s.enum) return s.enum.includes(v) ? [] : [`${at}: enum`];
  if (s.type && ![s.type].flat().includes(typeOf(v))) return [`${at}: ${typeOf(v)} is not ${s.type}`];
  if (typeof v === "string") {
    if (s.pattern && !new RegExp(s.pattern).test(v)) return [`${at}: pattern`];
    if (s.format === "date-time" && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(v)) return [`${at}: date-time`];
    if (s.format === "date" && !/^\d{4}-\d\d-\d\d$/.test(v)) return [`${at}: date`];
    if (s.format === "uri" && !URL.canParse(v)) return [`${at}: uri`];
  }
  if (Array.isArray(v)) return s.items ? v.flatMap((x, i) => faults(s.items, x, `${at}[${i}]`)) : [];
  if (typeOf(v) !== "object" || !s.properties) return [];
  const o = v as Record<string, unknown>;
  return [...(s.required ?? []).filter((k: string) => !(k in o)).map((k: string) => `${at}.${k}: missing`),
    ...Object.entries(o).flatMap(([k, x]) => (s.properties[k] ? faults(s.properties[k], x, `${at}.${k}`) : [`${at}.${k}: not in the contract`]))];
}
const seen = new Set<string>();
function conforms(method: string, parts: string[], a: Answer) {
  const paths = Object.keys(doc.paths);
  const at = paths.find((p) => { const q = p.split("/").filter(Boolean); return q.length === parts.length && q.every((x, i) => x.startsWith("{") || x === parts[i]); });
  const op = at && doc.paths[at][method.toLowerCase()];
  const schema = op ? deref(op.responses[String(a.status)] ?? {}).content : { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } };
  expect(schema, `${method} /${parts.join("/")} answered ${a.status}, which the contract does not name`).toBeDefined();
  const type = a.headers.get("content-type")!.split(";")[0];
  expect(Object.keys(schema)).toEqual([type]);
  expect(faults(schema[type].schema, a.body)).toEqual([]);
  if (op) seen.add(`${method} ${at} ${a.status}`);
}

const booking = (c: Clinic, o: Record<string, unknown> = {}) => ({
  treatment: c.treatmentSlug, branch: c.branchSlug, starts_at: c.slots[n % c.slots.length].startsAt, name: "Pasien Contoh", whatsapp: `0812${String(70_000_000 + ++n)}`, birth_date: "1994-05-02", sex: "female",
  privacy_version: 1, human_check: "token", visitor_ip: `192.0.2.${n % 250}`, ...o,
});
const idem = () => `langkah-${randomBytes(12).toString("hex")}`;
const version = async (k: Key) => (await call(k, "GET", "/site")).body.legal.find((l: { kind: string }) => l.kind === "kebijakan-privasi").version as number;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  desk = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 3 }, VENDOR_GROUP_ROLE);
  owner = testPool({ connectionString: h.ownerUrl(), max: 3 });
  iso = { owner, app } as unknown as IsolationEnv;
  const person = async (role: string): Promise<Person> => {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [`Tim ${role}`, `tim-api-${++n}@klinikmu-sintetis.test`])).rows[0].id;
    const c = await owner.connect();
    try {
      if (role === "boot") await bootstrapVendor(c, acc, "Rani Pemilik", "203.0.113.0/24", "Kantor");
      else await createVendorStaff(c, { accountId: po.acc, ip: IP, mfaAt: new Date() }, acc, `Tim ${role}`, [role as "support"]);
    } finally { c.release(); }
    const token = `tok${randomBytes(16).toString("hex")}`;
    await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now())`, [acc, token]);
    return { token, ip: IP, acc };
  };
  po = await person("boot"); sup = await person("support"); aud = await person("vendor_auditor");
  A = await clinic(); B = await clinic();
  for (const c of [A, B]) {
    await flag(c, true);
    expect((await K.consoleHuman(desk, sup, c.tenantId, ["klinik-a.test"], 1)).ok).toBe(true);
  }
});
afterAll(async () => {
  for (const p of [owner, desk, app]) await p?.end();
  await h?.close();
});

describe("making and withdrawing a key", () => {
  const as = (role: "marketing" | "admin_pusat", fn: (db: pg.PoolClient) => Promise<unknown>) => (async () => {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [role, `${role}-api-${++n}@klinik-sintetis.test`])).rows[0].id;
    const { staffId } = await createMembership(owner, { tenantId: A.tenantId, accountId: acc, displayName: role });
    await assignRole(h.admin, { tenantId: A.tenantId, staffId, role });
    return withTenantContext(app, { tenantId: A.tenantId, staffId, roles: [role], allowedBranchIds: "*" }, fn);
  })();
  const why = (p: Promise<unknown>) => p.then(() => "ok", (e: Error & { constraint?: string }) => e.constraint ?? /ERR_[A-Z_]+(: \w+)?/.exec(e.message)?.[0] ?? e.message);
  it("stores a hash only, and shows the clinic its own keys", async () => {
    const k = await newKey(B, "server");
    const row = (await h.admin.query(`select * from public_api_keys where id = $1`, [k.id])).rows[0];
    expect(JSON.stringify(row)).not.toContain(k.secret.slice(4));
    expect(row.hint).toBe(k.secret.slice(4, 12));
    const list = (c: Clinic) => asSitusOwner(iso, c.tenantId, (db) => K.accessView(db as pg.PoolClient));
    expect((await list(B)).keys.find((x) => x.id === k.id)).toMatchObject({ state: "live", hint: row.hint });
    expect(JSON.stringify(await list(A))).not.toContain(k.id);
    expect(await why(asSitusOwner(iso, A.tenantId, (db) => K.withdrawKey(db as pg.PoolClient, k.id)))).toBe("ERR_NOT_FOUND: key");
    expect(await why(asSitusOwner(iso, A.tenantId, (db) => db.query(`select * from public_api_keys`)))).toContain("permission denied");
    await expect(h.admin.query(`update public_api_keys set scopes = '{site:read}' where id = $1`, [k.id])).rejects.toThrow("ERR_IMMUTABLE");
    expect(await asSitusOwner(iso, B.tenantId, async (db) => [await K.withdrawKey(db as pg.PoolClient, k.id), await K.withdrawKey(db as pg.PoolClient, k.id)])).toEqual([true, false]);
  });
  it("is refused to other roles, without the flag, without an address, beyond a year, and beyond five", async () => {
    expect(await why(as("marketing", (db) => K.accessView(db)))).toContain("ERR_FORBIDDEN");
    expect(await why(as("admin_pusat", (db) => K.accessView(db)))).toBe("ok");
    expect(await why(newKey(A, "browser", { scopes: WRITE }))).toBe("public_api_keys_kind_check");
    expect(await why(newKey(A, "browser", { origins: [] }))).toBe("public_api_keys_kind_check");
    for (const bad of ["http://klinik-a.test", "https://*.klinik-a.test", "https://klinik-a.test/", "https://localhost", "https://klinik-a.test:443"]) expect(await why(newKey(A, "browser", { origins: [bad] }))).toBe("public_api_keys_origin_check");
    expect(await why(newKey(A, "server", { origins: ["https://lain.test"] }))).toBe("ERR_GATE_CLOSED: human_check");
    expect(await why(newKey(A, "server", { origins: ["https://bukanklinik-a.test"] }))).toBe("ERR_GATE_CLOSED: human_check");
    expect(await why(newKey(A, "browser", { until: inYear(400) }))).toBe("ERR_INVALID_INPUT: until");
    const c = await clinic();
    expect(await why(newKey(c, "browser"))).toBe("ERR_GATE_CLOSED: api_off");
    await flag(c, true);
    const all = await Promise.all(Array.from({ length: 7 }, () => why(newKey(c, "browser"))));
    expect(all.filter((x) => x === "ok")).toHaveLength(5);
  });
  it("reads an address as people type it", () => {
    expect(["www.klinik-a.test/kontak", "https://Klinik-A.test", "http://klinik-a.test", "localhost", "https://klinik-a.test:8443", "10.0.0.1", ""].map(originOf))
      .toEqual(["https://www.klinik-a.test", "https://klinik-a.test", null, null, "https://klinik-a.test:8443", null, null]);
  });
});

describe("who gets an answer", () => {
  it("only a live key of the right kind, in the right place", async () => {
    const [web, srv] = [await newKey(A, "browser"), await newKey(A, "server")];
    expect((await call(web, "GET", "/site")).status).toBe(200);
    expect((await call(srv, "GET", "/site")).status).toBe(200);
    for (const bad of [null, { kind: "browser" as const, secret: K.newSecret("browser") }, { kind: "server" as const, secret: web.secret }, { kind: "browser" as const, secret: srv.secret }]) {
      expect(await call(bad, "GET", "/site")).toMatchObject({ status: 401, body: { code: "ERR_UNAUTHENTICATED" } });
    }
    expect((await call(web, "GET", "/site", { origin: "https://orang-lain.test" })).status).toBe(403);
    expect((await call(web, "GET", "/site", { origin: null })).status).toBe(403);
    expect((await call(srv, "GET", "/site", { origin: SITE })).status).toBe(403);
    const good = await call(web, "GET", "/site");
    expect([good.headers.get("access-control-allow-origin"), good.headers.get("access-control-allow-credentials"), good.headers.get("cache-control")]).toEqual([SITE, null, "private, no-store"]);
    expect((await call(web, "GET", "/site", { origin: "https://orang-lain.test" })).headers.get("access-control-allow-origin")).toBeNull();
    const pre = await call(null, "OPTIONS", "/site", { origin: SITE });
    expect([pre.status, pre.headers.get("access-control-allow-methods"), pre.headers.get("access-control-allow-headers")]).toEqual([204, "GET", "x-klinik-key"]);
    await asSitusOwner(iso, A.tenantId, (db) => K.withdrawKey(db as pg.PoolClient, web.id));
    expect((await call(web, "GET", "/site")).status).toBe(401);
    await asSitusOwner(iso, A.tenantId, (db) => K.withdrawKey(db as pg.PoolClient, srv.id));
  });
  it("an ended key, a switched-off clinic and a site that is down", async () => {
    const c = await clinic();
    await flag(c, true);
    const k = await newKey(c, "browser");
    await flag(c, false);
    expect(await call(k, "GET", "/site")).toMatchObject({ status: 403, body: { code: "ERR_FORBIDDEN" } });
    await flag(c, true);
    await asSitusOwner(iso, c.tenantId, (db) => unpublishPublicSite(db as pg.PoolClient));
    expect((await call(k, "GET", "/site")).status).toBe(404);
    await asSitusOwner(iso, c.tenantId, (db) => publishPublicSite(db as pg.PoolClient));
    expect((await call(k, "GET", "/site")).status).toBe(200);
    await h.admin.query(`alter table tenants_registry disable trigger user`);
    await h.admin.query(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [c.tenantId]);
    expect((await call(k, "GET", "/site")).status).toBe(404);
    await h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [c.tenantId]);
    await h.admin.query(`alter table tenants_registry enable trigger user`);
    await h.admin.query(`alter table public_api_keys disable trigger user`);
    await h.admin.query(`update public_api_keys set created_at = now() - interval '9 days', expires_at = now() - interval '1 second' where id = $1`, [k.id]);
    await h.admin.query(`alter table public_api_keys enable trigger user`);
    expect((await call(k, "GET", "/site")).status).toBe(401);
  });
  it("too many calls: per visitor, per key, and for guessed keys, without touching a good key at the same address", async () => {
    const at = new Date().getSeconds();
    if (at > 45) await new Promise((r) => setTimeout(r, (61 - at) * 1000)); // the window is a clock minute
    const web = await newKey(A, "browser");
    const many = await Promise.all(Array.from({ length: 21 }, () => call(web, "GET", `/booking-terms?treatment=${A.treatmentSlug}&branch=${A.branchSlug}`, { ip: "198.51.100.251" })));
    expect(many.map((r) => r.status).filter((s) => s === 429)).toHaveLength(1);
    const no = many.find((r) => r.status === 429)!;
    expect(Number(no.headers.get("retry-after"))).toBeGreaterThan(0);
    expect([no.headers.get("ratelimit-limit"), no.headers.get("ratelimit-remaining")]).toEqual(["20", "0"]);
    expect((await call(web, "GET", `/booking-terms?treatment=${A.treatmentSlug}&branch=${A.branchSlug}`)).status).toBe(200); // another visitor
    const srv = await newKey(A, "server");
    const posts = await Promise.all(Array.from({ length: 21 }, () => call(srv, "POST", "/bookings", { body: {}, idem: idem() })));
    expect(posts.filter((r) => r.status === 429)).toHaveLength(1);
    const guess = () => call({ kind: "server", secret: K.newSecret("server") }, "GET", "/site", { ip: "198.51.100.252" });
    for (let i = 0; i < 30; i++) expect((await guess()).status).toBe(401);
    expect((await guess()).status).toBe(429);
    expect((await call(web, "GET", "/site", { ip: "198.51.100.252" })).status).toBe(200); // many clinics share one hosting address
    expect((await h.admin.query(`select count(*)::int as n from public_api_counts where bucket like '%198.51%'`)).rows[0].n).toBe(0);
    for (const k of [web, srv]) await asSitusOwner(iso, A.tenantId, (db) => K.withdrawKey(db as pg.PoolClient, k.id));
  }, 120_000);
});

describe("reading", () => {
  let web: Key, webB: Key;
  beforeAll(async () => { web = await newKey(A, "browser"); webB = await newKey(B, "browser"); });
  const paths = (c: Clinic) => ["/site", "/branches", `/branches/${c.branchSlug}`, "/treatments", `/treatments/${c.treatmentSlug}`, "/doctors", `/slots?treatment=${c.treatmentSlug}&branch=${c.branchSlug}&date=${c.slotDate}`, `/booking-terms?treatment=${c.treatmentSlug}&branch=${c.branchSlug}`];
  it("answers with what this clinic published, never with another clinic's data, an id or a hidden price", async () => {
    for (const p of paths(A)) {
      const r = await call(web, "GET", p);
      expect([p, r.status]).toEqual([p, 200]);
      const text = JSON.stringify(r.body);
      for (const foreign of [B.brandMarker, B.slug, B.treatmentSlug, A.tenantId, A.branchId]) expect(text).not.toContain(foreign);
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
      expect(text).not.toMatch(/400\.?000/); // the normal price in the catalogue; the clinic did not publish it
    }
    for (const p of paths(B).filter((x) => /[?]|\/.+\//.test(x))) expect([p, (await call(web, "GET", p)).status]).toEqual([p, 404]);
    expect((await call(webB, "GET", `/treatments/${B.treatmentSlug}`)).status).toBe(200);
    const slots = await call(web, "GET", `${paths(A)[6]}&days=2`);
    expect(slots.body.days.map((d: { slots: unknown[] }) => d.slots.length > 0)).toEqual([true, false]);
    expect((await call(web, "GET", "/doctors/tidak-ada")).status).toBe(404);
    expect((await call(web, "GET", "/pasien")).status).toBe(404);
  });
  it("shows the amount once the clinic publishes it, and nothing of a section that is off", async () => {
    const c = await clinic();
    await flag(c, true);
    const k = await newKey(c, "browser");
    const save = (o: { price: boolean; branches: boolean }) => asSitusOwner(iso, c.tenantId, async (db) => {
      const d = db as pg.PoolClient;
      await saveSiteSettings(d, { slug: c.slug, brandName: c.brandMarker, oneLine: null, showTreatments: true, showBranches: o.branches, showDoctors: false, tariffListAllowed: o.price });
      await savePublicWebField(d, { itemId: c.serviceItemId, publicSlug: c.treatmentSlug, published: true, publishPrice: o.price, purpose: `Perawatan dasar kulit di ${c.brandMarker}.`, performedBy: "Terapis terlatih" });
      const src = await getPublicWebReviewSource(d, c.serviceItemId); // changed terms are read again before they go out
      await approvePublicWebReview(d, c.serviceItemId, { version: src.activeVersion, artifactSha256: src.artifactSha256 });
      expect(await publishPublicSite(d)).toMatchObject({ ok: true });
    });
    await save({ price: true, branches: false });
    expect((await call(k, "GET", `/treatments/${c.treatmentSlug}`)).body.price).toMatchObject({ type: "amount", amount: 400000, currency: "IDR" });
    expect([(await call(k, "GET", "/branches")).status, (await call(k, "GET", "/doctors")).status]).toEqual([404, 404]);
  });
  it("refuses a clinic named by the caller, unknown and repeated parameters, and a missing scope", async () => {
    for (const q of [`slug=${B.slug}`, `tenant=${B.tenantId}`, `clinic=${B.slug}`]) expect((await call(web, "GET", `/treatments?${q}`)).status).toBe(400);
    const s = paths(A)[6];
    for (const p of [`${s}&days=8`, `${s}&date=2027-01-01`, `/slots?treatment=${A.treatmentSlug}&branch=${A.branchSlug}&date=besok`]) expect((await call(web, "GET", p)).status).toBe(400);
    const narrow = await newKey(B, "browser", { scopes: ["site:read"] });
    expect((await call(narrow, "GET", paths(B)[6])).status).toBe(403);
    expect((await call(web, "POST", "/bookings", { body: booking(A), idem: idem() })).status).toBe(403);
  });
});

describe("booking", () => {
  let srv: Key & { id: string }, srvB: Key;
  beforeAll(async () => {
    srv = await newKey(A, "server"); srvB = await newKey(B, "server");
    await h.admin.query(`delete from public_api_counts`);
  });
  const fresh = async () => { await h.admin.query(`delete from public_api_counts`); await h.admin.query(`update public_booking_intents set created_at = created_at - interval '16 minutes' where consumed_at is not null or purged_at is not null`); };
  const intents = async (c: Clinic) => (await h.admin.query(`select count(*)::int as n from public_booking_intents where tenant_id = $1`, [c.tenantId])).rows[0].n as number;
  it("goes through code and confirmation once, however often a step is sent", async () => {
    await fresh();
    const body = booking(A, { privacy_version: await version(srv) }), step1 = idem(), before = [await intents(A), sent.length];
    const one = await call(srv, "POST", "/bookings", { body, idem: step1 });
    expect(one.status).toBe(202);
    expect(await call(srv, "POST", "/bookings", { body, idem: step1 })).toMatchObject({ status: 202, body: one.body }); // the human check of this body would not pass twice
    expect([await intents(A), sent.length]).toEqual([before[0] + 1, before[1] + 1]);
    expect(await call(srv, "POST", "/bookings", { body: { ...body, name: "Orang Lain" }, idem: step1 })).toMatchObject({ status: 409, body: { code: "ERR_IDEMPOTENCY_CONFLICT" } });
    const booking_token = one.body.booking_token as string, code = sent.at(-1)!.code;
    expect(JSON.stringify(one.body)).not.toContain(body.whatsapp.slice(4));
    // too early for another code
    expect(await call(srv, "POST", "/bookings/code", { body: { booking_token }, idem: idem() })).toMatchObject({ status: 429 });
    // another clinic's key cannot use the token
    expect(await call(srvB, "POST", "/bookings/confirm", { body: { booking_token, code }, idem: idem() })).toMatchObject({ status: 410 });
    const wrongCode = code === "111111" ? "222222" : "111111", w = idem();
    for (let i = 0; i < 2; i++) expect(await call(srv, "POST", "/bookings/confirm", { body: { booking_token, code: wrongCode }, idem: w })).toMatchObject({ status: 422, body: { attempts_remaining: 4 } });
    const step3 = idem();
    const [x, y] = await Promise.all([1, 2].map(() => call(srv, "POST", "/bookings/confirm", { body: { booking_token, code }, idem: step3 })));
    expect([x.status, y.status, x.body.reference]).toEqual([201, 201, y.body.reference]);
    expect(Date.parse(x.body.starts_at)).toBe(Date.parse(body.starts_at));
    expect((await h.admin.query(`select a.source, a.channel from public_booking_intents i join appointments a on a.id = i.appointment_id join public_api_bookings r on r.intent_hash = i.intent_hash and r.call = 'request' where r.key_id = $1`, [srv.id])).rows)
      .toEqual([{ source: "situs-web", channel: "online" }]);
    // nobody reads a booking afterwards: a new call with the old token is refused
    expect((await call(srv, "POST", "/bookings/confirm", { body: { booking_token, code }, idem: idem() })).status).toBe(409);
    const kept = JSON.stringify((await h.admin.query(`select * from public_api_bookings`)).rows);
    for (const secret of [body.name, body.whatsapp.slice(1), code, booking_token, step1]) expect(kept).not.toContain(secret);
  });
  it("another code after a minute; five wrong codes end it", async () => {
    await fresh();
    const one = await call(srv, "POST", "/bookings", { body: booking(A, { privacy_version: await version(srv) }), idem: idem() });
    const booking_token = one.body.booking_token as string;
    await h.admin.query(`update public_booking_intents set last_sent_at = now() - interval '61 seconds' where tenant_id = $1`, [A.tenantId]);
    const again = idem(), count = sent.length;
    for (let i = 0; i < 2; i++) expect((await call(srv, "POST", "/bookings/code", { body: { booking_token }, idem: again })).status).toBe(202);
    expect(sent.length).toBe(count + 1);
    const bad = sent.at(-1)!.code === "111111" ? "222222" : "111111";
    const tries = [];
    for (let i = 0; i < 6; i++) tries.push((await call(srv, "POST", "/bookings/confirm", { body: { booking_token, code: bad }, idem: idem() })).status);
    expect(tries).toEqual([422, 422, 422, 422, 410, 410]);
    expect((await call(srv, "POST", "/bookings/code", { body: { booking_token }, idem: idem() })).status).toBe(410);
  });
  it("refuses before anything is stored: clinic in the body, old privacy text, bad fields, no Idempotency-Key, too long", async () => {
    await fresh();
    const v = await version(srv), before = [await intents(A), await intents(B), sent.length];
    const go = (o: Record<string, unknown>, key: string | undefined = idem()) => call(srv, "POST", "/bookings", { body: booking(A, { privacy_version: v, ...o }), idem: key });
    for (const o of [{ slug: B.slug }, { tenant: B.tenantId }, { clinic: B.slug }]) expect(await go(o)).toMatchObject({ status: 400, body: { fields: [{ name: Object.keys(o)[0] }] } });
    expect((await go({ privacy_version: v + 1 })).body.code).toBe("ERR_VERSION_CONFLICT");
    expect((await go({ whatsapp: "12345", sex: "x", birth_date: "2020-02-31", visitor_ip: "rumah" })).body.fields.map((f: { name: string }) => f.name)).toEqual(["whatsapp", "birth_date", "sex", "visitor_ip"]);
    expect((await go({}, "pendek")).status).toBe(400);
    expect((await go({ human_check: "x".repeat(9000) })).status).toBe(400);
    expect((await go({ treatment: B.treatmentSlug, branch: B.branchSlug })).status).toBe(404);
    expect((await go({ starts_at: "2027-01-01T01:07:00Z" })).status).toBe(400);
    expect([await intents(A), await intents(B), sent.length]).toEqual(before);
  });
  it("asks Cloudflare for the page of the key; a refusal gives the Idempotency-Key back, a failed sender does not", async () => {
    await fresh();
    const v = await version(srv), env = { TURNSTILE_SECRET_KEY: "rahasia-uji" }, key = idem(), body = booking(A, { privacy_version: v });
    const cf = vi.spyOn(globalThis, "fetch");
    const says = (hostname: string, success = true) => cf.mockResolvedValueOnce(Response.json({ success, hostname }));
    try {
      says("www.klinik-lain.test");
      expect(await call(srv, "POST", "/bookings", { body, idem: key, env })).toMatchObject({ status: 400, body: { fields: [{ name: "human_check" }] } });
      says("www.klinik-a.test", false);
      expect((await call(srv, "POST", "/bookings", { body, idem: key, env })).status).toBe(400);
      says("www.klinik-a.test");
      expect((await call(srv, "POST", "/bookings", { body, idem: key, env })).status).toBe(202);
      expect(cf).toHaveBeenCalledTimes(3);
    } finally { cf.mockRestore(); }
    const down: PublicBookingOtpPort = { sendOtp: async () => { throw new Error("down"); } }, k2 = idem(), b2 = booking(A, { privacy_version: v });
    for (let i = 0; i < 2; i++) expect((await call(srv, "POST", "/bookings", { body: b2, idem: k2, port: down })).status).toBe(503);
    // the console takes the address out: writing stops at once, reading goes on
    expect((await K.consoleHuman(desk, sup, A.tenantId, [], null)).ok).toBe(true);
    expect((await call(srv, "POST", "/bookings", { body: b2, idem: idem() })).status).toBe(403);
    expect((await call(srv, "GET", "/site")).status).toBe(200);
    expect((await K.consoleHuman(desk, sup, A.tenantId, ["klinik-a.test"], 1)).ok).toBe(true);
  });
  it("a time that was taken in between", async () => {
    await fresh();
    const v = await version(srv), same = { privacy_version: v, starts_at: A.slots.at(-1)!.startsAt };
    const first = await call(srv, "POST", "/bookings", { body: booking(A, same), idem: idem() }), c1 = sent.at(-1)!.code;
    const second = await call(srv, "POST", "/bookings", { body: booking(A, same), idem: idem() }), c2 = sent.at(-1)!.code;
    expect((await call(srv, "POST", "/bookings/confirm", { body: { booking_token: first.body.booking_token, code: c1 }, idem: idem() })).status).toBe(201);
    expect(await call(srv, "POST", "/bookings/confirm", { body: { booking_token: second.body.booking_token, code: c2 }, idem: idem() })).toMatchObject({ status: 409, body: { code: "ERR_VERSION_CONFLICT" } });
  });
});

describe("KlinikMu", () => {
  it("a page drawn before a colleague's note does not take the colleague's address out again", async () => {
    const row = async () => { const l = await K.consoleAccess(desk, sup); return (l.ok ? l.data.rows.find((r) => r.tenantId === B.tenantId) : undefined)!; };
    const drawn = await row();
    expect((await K.consoleHuman(desk, sup, B.tenantId, [...drawn.humanHosts, "b.test"], 1, drawn.humanAt)).ok).toBe(true);
    expect(await K.consoleHuman(desk, sup, B.tenantId, [...drawn.humanHosts, "c.test"], 1, drawn.humanAt)).toMatchObject({ ok: false, code: "ERR_VERSION_CONFLICT", reason: "human_moved" });
    expect(await K.consoleHuman(desk, sup, B.tenantId, [], null, drawn.humanAt)).toMatchObject({ ok: false, reason: "human_moved" });
    const after = await row();
    expect(after.humanHosts).toEqual([...drawn.humanHosts, "b.test"]);
    expect((await K.consoleHuman(desk, sup, B.tenantId, [...drawn.humanHosts, "b.test"], 1, drawn.humanAt)).ok).toBe(true); // the answer was lost
    expect(await row()).toEqual(after);
    expect(await K.consoleHuman(desk, sup, randomUUID(), ["d.test"], 1, drawn.humanAt)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await K.consoleHuman(desk, aud, B.tenantId, ["d.test"], 1, drawn.humanAt)).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    expect((await K.consoleHuman(desk, sup, B.tenantId, drawn.humanHosts, drawn.humanSlot, (await row()).humanAt)).ok).toBe(true);
  });
  it("sees every clinic's access without a secret, withdraws with a reason; the auditor is refused", async () => {
    const k = await newKey(B, "browser");
    const list = await K.consoleAccess(desk, sup);
    const mine = list.ok ? list.data.rows.find((r) => r.tenantId === B.tenantId) : undefined;
    expect(mine).toMatchObject({ on: true, published: true, humanHosts: ["klinik-a.test"], humanSlot: 1 });
    expect(mine!.keys.find((x) => x.id === k.id)).toMatchObject({ state: "live", hint: k.secret.slice(4, 12) });
    expect(JSON.stringify(list)).not.toContain(K.keySha(k.secret));
    expect((await K.consoleAccess(desk, aud)).ok).toBe(false);
    expect((await K.consoleHuman(desk, aud, B.tenantId, ["a.test"], 1)).ok).toBe(false);
    expect(await K.consoleHuman(desk, sup, B.tenantId, ["https://a.test"], 1)).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await K.consoleWithdraw(desk, sup, k.id, "")).toMatchObject({ code: "ERR_INVALID_INPUT" });
    expect((await K.consoleWithdraw(desk, sup, k.id, "Kunci tersebar di halaman lain")).ok).toBe(true);
    expect(await K.consoleWithdraw(desk, sup, k.id, "Kunci tersebar di halaman lain")).toMatchObject({ code: "ERR_VERSION_CONFLICT" });
    expect((await call(k, "GET", "/site")).status).toBe(401);
    const seenByClinic = await asSitusOwner(iso, B.tenantId, (db) => K.accessView(db as pg.PoolClient));
    expect(seenByClinic.keys.find((x) => x.id === k.id)).toMatchObject({ state: "withdrawn", byVendor: true, note: "Kunci tersebar di halaman lain" });
  });
});

describe("attacks (c-check-api)", () => {
  let c: Clinic, srv: Key & { id: string }, web: Key & { id: string }, v: number;
  const clean = () => h.admin.query(`delete from public_api_counts`);
  const step1 = (k: Key, at: Clinic, o: Record<string, unknown> = {}) => call(k, "POST", "/bookings", { body: booking(at, { privacy_version: v, ...o }), idem: idem() });
  beforeAll(async () => {
    c = await clinic();
    await flag(c, true);
    expect((await K.consoleHuman(desk, sup, c.tenantId, ["klinik-a.test"], 1)).ok).toBe(true);
    [srv, web] = [await newKey(c, "server"), await newKey(c, "browser")];
    v = await version(srv);
  });
  it("words and times that cannot exist are the caller's fault, not a broken service", async () => {
    await clean();
    expect(await step1(srv, c, { name: "Pasien\u0000Contoh" })).toMatchObject({ status: 400, body: { fields: [{ name: "name" }] } });
    for (const starts_at of ["2027-02-30T02:00:00Z", "2027-02-01T24:00:00Z"]) expect(await step1(srv, c, { starts_at })).toMatchObject({ status: 400, body: { fields: [{ name: "starts_at" }] } });
    const at = `/slots?treatment=${c.treatmentSlug}&branch=${c.branchSlug}`;
    expect((await call(web, "GET", `${at}&date=9999-12-28&days=7`)).status).toBe(400);
    expect((await call(web, "GET", `${at}&date=0000-01-01`)).status).toBe(400);
  });
  it("the visitor addresses that one clinic's server names close nothing at another clinic", async () => {
    await clean();
    const visitor_ip = "192.0.2.251", other = await clinic();
    await flag(other, true);
    expect((await K.consoleHuman(desk, sup, other.tenantId, ["klinik-a.test"], 1)).ok).toBe(true);
    const srvO = await newKey(other, "server");
    for (let i = 0; i < 20; i++) expect((await step1(srv, c, { visitor_ip })).status).toBe(202);
    await clean();
    expect((await step1(srv, c, { visitor_ip })).status).toBe(429);
    expect((await step1(srvO, other, { visitor_ip })).status).toBe(202);
  }, 60_000);
  it("six requests for another code at the same moment send one", async () => {
    await clean();
    await h.admin.query(`update public_booking_intents set created_at = created_at - interval '16 minutes' where tenant_id = $1`, [c.tenantId]);
    const { body } = await step1(srv, c);
    await h.admin.query(`update public_booking_intents set last_sent_at = now() - interval '61 seconds' where tenant_id = $1`, [c.tenantId]);
    const slow: PublicBookingOtpPort = { sendOtp: async (m) => { await new Promise((r) => setTimeout(r, 400)); sent.push({ to: m.phoneE164, code: m.otpCode }); } }, before = sent.length;
    const all = await Promise.all(Array.from({ length: 6 }, () => call(srv, "POST", "/bookings/code", { body: { booking_token: body.booking_token }, idem: idem(), port: slow })));
    expect([sent.length - before, all.filter((r) => r.status === 202).length]).toEqual([1, 1]);
    expect((await call(srv, "POST", "/bookings/confirm", { body: { booking_token: body.booking_token, code: sent.at(-1)!.code }, idem: idem() })).status).toBe(201);
  });
  it("the same confirmation sent twice at once spends one try and gives one answer; a send that failed is not tried again under its key", async () => {
    await clean();
    await h.admin.query(`update public_booking_intents set created_at = created_at - interval '16 minutes' where tenant_id = $1`, [c.tenantId]);
    const { body } = await step1(srv, c), code = sent.at(-1)!.code, wrongCode = code === "111111" ? "222222" : "111111", key = idem();
    const twice = await Promise.all([1, 2, 3].map(() => call(srv, "POST", "/bookings/confirm", { body: { booking_token: body.booking_token, code: wrongCode }, idem: key })));
    expect(twice.map((r) => [r.status, r.body.attempts_remaining])).toEqual([[422, 4], [422, 4], [422, 4]]);
    await h.admin.query(`update public_booking_intents set last_sent_at = now() - interval '61 seconds' where tenant_id = $1`, [c.tenantId]);
    const down: PublicBookingOtpPort = { sendOtp: async () => { throw new Error("down"); } }, k2 = idem(), again = () => call(srv, "POST", "/bookings/code", { body: { booking_token: body.booking_token }, idem: k2, port: down });
    expect([(await again()).status, (await again()).status]).toEqual([503, 503]);
    expect((await call(srv, "POST", "/bookings/confirm", { body: { booking_token: body.booking_token, code }, idem: idem() })).status).toBe(201); // the first code still holds
  });
  it("a call given up by a dead process is taken over after a minute, not before", async () => {
    await clean();
    const free = (await call(srv, "GET", `/slots?treatment=${c.treatmentSlug}&branch=${c.branchSlug}&date=${c.slotDate}`)).body.days[0].slots;
    const { body } = await step1(srv, c, { starts_at: free[0].starts_at }), code = sent.at(-1)!.code, key = idem();
    const go = () => call(srv, "POST", "/bookings/confirm", { body: { booking_token: body.booking_token, code }, idem: key });
    const ok = await go();
    expect(ok.status).toBe(201);
    const age = (s: string) => h.admin.query(`update public_api_bookings set answer = null, created_at = clock_timestamp() - $2::interval where key_id = $1 and idem_sha256 = $3`, [srv.id, s, sha256Hex(`idem:${key}`)]);
    expect((await age("10 seconds")).rowCount).toBe(1);
    expect(await go()).toMatchObject({ status: 409, body: { code: "ERR_IDEMPOTENCY_CONFLICT" } });
    await h.admin.query(`update public_api_bookings set created_at = clock_timestamp() - interval '61 seconds' where key_id = $1 and answer is null`, [srv.id]);
    expect(await go()).toMatchObject({ status: 201, body: ok.body });
  }, 30_000);
  it("a key that ended, or a clinic switched off, starts no booking step; a key that writes needs every address prepared", async () => {
    const claim = () => app.query(`select public_api_claim($1, 'request', $2, $2, $2, 1) as r`, [srv.id, randomBytes(32).toString("hex")]).then((r) => r.rows[0].r.state, (e: Error) => /ERR_[A-Z]+/.exec(e.message)?.[0]);
    expect(await claim()).toBe("new");
    await flag(c, false);
    expect(await claim()).toBe("ERR_FORBIDDEN");
    await flag(c, true);
    await h.admin.query(`alter table public_api_keys disable trigger user`);
    await h.admin.query(`update public_api_keys set created_at = now() - interval '9 days', expires_at = now() - interval '1 second' where id = $1`, [srv.id]);
    expect(await claim()).toBe("ERR_FORBIDDEN");
    await h.admin.query(`update public_api_keys set expires_at = now() + interval '30 days' where id = $1`, [srv.id]);
    await h.admin.query(`alter table public_api_keys enable trigger user`);
    await expect(newKey(c, "server", { origins: [SITE, "https://alamat-lain.test"] })).rejects.toThrow(/human_check/);
  });
  it("a key with two addresses stops when the human check of one of them is taken away", async () => {
    const two = await clinic(), A = "https://klinik-dua.test", B = "https://klinik-dua-lama.test";
    await flag(two, true);
    const hosts = async (list: string[]) => expect((await K.consoleHuman(desk, sup, two.tenantId, list, 1)).ok).toBe(true);
    await hosts(["klinik-dua.test", "klinik-dua-lama.test"]);
    const key = await newKey(two, "server", { origins: [A, B] });
    const claim = () => app.query(`select public_api_claim($1, 'request', $2, $2, $2, 1) as r`, [key.id, randomBytes(32).toString("hex")]).then((r) => r.rows[0].r.state, (e: Error) => /ERR_[A-Z]+/.exec(e.message)?.[0]);
    expect(await claim()).toBe("new");
    await hosts(["klinik-dua.test"]);
    expect(await claim()).toBe("ERR_FORBIDDEN");
    await hosts(["klinik-dua.test", "klinik-dua-lama.test"]);
    expect(await claim()).toBe("new");
  });
  it("a treatment taken off the site between code and confirmation is gone, not a broken service", async () => {
    await clean();
    const { body } = await step1(srv, c, { starts_at: c.slots.at(-3)!.startsAt }), code = sent.at(-1)!.code;
    await h.admin.query(`update public_web_fields set published = false where tenant_id = $1`, [c.tenantId]);
    try {
      expect(await call(srv, "POST", "/bookings/confirm", { body: { booking_token: body.booking_token, code }, idem: idem() })).toMatchObject({ status: 404, body: { code: "ERR_NOT_FOUND" } });
    } finally { await h.admin.query(`update public_web_fields set published = true where tenant_id = $1`, [c.tenantId]); }
  });
  it("a refused call counts too: wrong page, server key in a page, a browser key that writes", async () => {
    const at = new Date().getSeconds();
    if (at > 45) await new Promise((r) => setTimeout(r, (61 - at) * 1000));
    await clean();
    const flood = async (max: number, fn: () => Promise<Answer>) => {
      const all = await Promise.all(Array.from({ length: max + 3 }, fn));
      expect(all.map((r) => r.status).filter((s) => s === 429).length).toBeGreaterThan(0);
      expect(all.every((r) => r.status === 429 || r.status === 403)).toBe(true);
      return fn();
    };
    await flood(60, () => call(web, "POST", "/bookings", { body: {}, idem: idem(), ip: "198.51.100.253" }));
    expect((await flood(60, () => call(web, "GET", "/site", { origin: "https://orang-lain.test", ip: "198.51.100.254" }))).status).toBe(429);
    expect((await flood(60, () => call(srv, "GET", "/site", { origin: SITE, ip: "198.51.100.255" }))).status).toBe(429);
  }, 90_000);
  it("shows only a doctor who agreed, without title and licence while those are not allowed, and nothing after the agreement ends", async () => {
    await clean();
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('dr. Tenang', $1, true) returning id`, [`dokter-api-${++n}@klinik-sintetis.test`])).rows[0].id;
    const { staffId } = await createMembership(owner, { tenantId: c.tenantId, accountId: acc, displayName: "NAMA-DALAM-SISTEM" });
    const role = await assignRole(h.admin, { tenantId: c.tenantId, staffId, role: "doctor" });
    await assignBranch(h.admin, { tenantId: c.tenantId, staffRoleId: role, branchId: c.branchId });
    await asSitusOwner(iso, c.tenantId, async (db) => {
      await saveSiteSettings(db as pg.PoolClient, { slug: c.slug, brandName: c.brandMarker, oneLine: null, showTreatments: true, showBranches: true, showDoctors: true });
      expect(await publishPublicSite(db as pg.PoolClient)).toMatchObject({ ok: true });
    });
    expect((await call(web, "GET", "/doctors")).body).toEqual({ data: [] }); // no agreement, no page
    const self = <T>(fn: (db: pg.PoolClient) => Promise<T>) => withTenantContext(app, { tenantId: c.tenantId, staffId, roles: ["doctor"], activeBranchId: c.branchId, allowedBranchIds: [c.branchId] }, fn);
    await self((db) => grantDoctorListingConsent(db, { staffId, publicSlug: "dr-tenang", displayName: "dr. Tenang", title: "Sp.DVE", scheduleSummary: "Senin 09.00 sampai 17.00", focusAreas: ["Perawatan jerawat"], showPhoto: false, showTitleAndSip: true }));
    const one = await call(web, "GET", "/doctors/dr-tenang");
    expect(one).toMatchObject({ status: 200, body: { slug: "dr-tenang", name: "dr. Tenang", title: null, licences: [], photo_url: null, branches: [c.branchSlug] } });
    expect(JSON.stringify(one.body)).not.toMatch(new RegExp(`NAMA-DALAM|${staffId}`));
    expect((await call(web, "GET", `/slots?treatment=${c.treatmentSlug}&branch=${c.branchSlug}&date=${c.slotDate}&doctor=dr-tenang`)).status).toBe(200);
    await self((db) => withdrawDoctorListingConsent(db, staffId));
    expect((await call(web, "GET", "/doctors/dr-tenang")).status).toBe(404);
  });
});

describe("the contract", () => {
  it("names every operation of the code and no other, and each one answered well in this file", async () => {
    const spec = Object.entries(doc.paths).flatMap(([p, ops]) => Object.keys(ops as object).map((m) => `${m.toUpperCase()} ${p.replace(/\{\w+\}/g, "*")}`)).sort();
    expect(spec).toEqual([...OPERATIONS.map((o) => `${o.method} /${o.path.join("/")}`), "GET /openapi.json"].sort());
    // Next answers a path with a slash at its end with a redirect, and a browser refuses a redirect to its CORS question.
    expect(Object.keys(doc.paths).filter((p) => p.endsWith("/"))).toEqual([]);
    expect((await call(null, "GET", "/openapi.json")).status).toBe(200);
    const good = [...seen].filter((s) => / 20\d$/.test(s)).map((s) => s.replace(/ 20\d$/, "").replace(/\{\w+\}/g, "*"));
    expect(spec.filter((s) => !good.includes(s))).toEqual([]);
  });
  it("is served on the fixed booking host only", () => {
    const cfg = hostConfigFromEnv({ APP_HOST: "app.test", BOOKING_HOST: "booking.test", VENDOR_HOST: "vendor.test", SITE_HOST: "situs.test" });
    const at = (host: string) => resolveRequest(cfg, host, "/api/v1/public/clinic/slots").allow;
    expect(["app.test", "booking.test", "vendor.test", "situs.test"].map(at)).toEqual([false, true, false, false]);
  });
});
