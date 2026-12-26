// The address of a clinic (spec/08-DOMAIN-ROUTING.md, DOM-1 to DOM-3 and DOM-6 to DOM-9): the table's rules, then the whole way of a request through src/proxy.ts and the
// public handlers against PostgreSQL. Two clinics, A and B; A also has an own domain. Own-domain commands and the worker: site-domains.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleDoctorPhotoGet } from "../../src/app/api/v1/public/doctor-photo/[slug]/[doctor]/handler";
import { handlePixelConsentPost } from "../../src/app/api/v1/public/pixel-consent/handler";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { RESERVED_SEGMENTS } from "../../src/lib/hosts";
import { createMembership } from "../../src/modules/org/identity";
import { boundMainName, checkClinicSiteConfig, clinicHostName, clinicSiteConfig, PROBE_PATH, probeAnswer, requestClinic, resolveHostName, siteUrl, turnstileKeys } from "../../src/modules/public-site/hosts";
import { proxy } from "../../src/proxy";
import { ensurePublishedSiteSeed } from "../isolation/cases/situs.cases";
import type { IsolationEnv } from "../isolation/case";
import { createHarness, type Harness, testPool } from "../rls/harness";

const BASE = "clinics.localhost", SECRET = "p".repeat(40), OWN = "www.klinik-alfa.co.id", NONCE = "n".repeat(20);
let A: string, B: string; // the slugs
const at = (slug: string) => `${slug}.${BASE}`;
let h: Harness, app: pg.Pool, owner: pg.Pool, url: string;
const tenant: Record<string, string> = {}, staff: Record<string, string> = {}, brand: Record<string, string> = {};

/** A clinic with a published site, by the same commands a clinic uses. */
async function clinic(): Promise<string> {
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Alamat', 'emkm')`, [t]);
  const branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'pst', 'Pusat', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const seed = await ensurePublishedSiteSeed({ app, owner } as unknown as IsolationEnv, t, branch);
  tenant[seed.slug] = t; brand[seed.slug] = seed.brandMarker;
  staff[seed.slug] = (await h.admin.query(`select updated_by from public_sites where tenant_id = $1`, [t])).rows[0].updated_by;
  return seed.slug;
}
/** A clinic that has not published yet. */
async function draft(slug: string): Promise<string> {
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Draf', 'emkm')`, [t]);
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('Pemilik', $1, true) returning id`, [`pemilik-${t}@klinik-sintetis.test`])).rows[0].id;
  const by = (await createMembership(owner, { tenantId: t, accountId: acc, displayName: "Pemilik" })).staffId;
  await h.admin.query(`insert into public_sites (tenant_id, slug, state, brand_name, updated_by) values ($1, $2, 'draft', 'Klinik Draf', $3)`, [t, slug, by]);
  return t;
}
/** An own domain as the worker leaves it (site-domains.test.ts proves the way there). */
const ownName = async (slug: string, name: string, state: string, o: { main?: boolean; proven?: boolean; worked?: boolean } = {}) =>
  (await h.admin.query(`insert into site_hostnames (tenant_id, kind, name, domain, state, reason, is_main, proof, proof_seen_at, probe_ok_at, activated_at, removed_at)
      values ($1, 'own', $2, $2, $3, case when $3 = 'failed' then 'probe_failed' end, $4, $5, $6, $7, $7, case when $3 = 'removed' then now() end) returning id`,
    [tenant[slug], name, state, o.main ?? false, "x".repeat(32), o.proven === false ? null : new Date(), state === "active" || o.worked ? new Date() : null])).rows[0].id as string;
const err = (p: Promise<unknown>) => p.then(() => "ok", (e: Error & { constraint?: string }) => /ERR_[A-Z_]+/.exec(e.message)?.[0] ?? e.constraint ?? e.message);
const env = { APP_HOST: "app.localhost", BOOKING_HOST: "booking.localhost", VENDOR_HOST: "vendor.localhost", SITE_HOST: "site.localhost", CLINIC_SITE_DOMAIN: BASE, SITE_PROBE_SECRET: SECRET, SITE_DOMAIN_ADAPTER: "mock" };
type Init = { method?: string; headers?: Record<string, string> };
const ask = (host: string, path = "/", o: Init = {}) => proxy(new NextRequest(new URL(path, "http://edge.internal"), { method: o.method ?? "GET", headers: { host, accept: "text/html", ...o.headers } }));
const rewritten = (r: Response) => { const to = r.headers.get("x-middleware-rewrite"); return to && new URL(to).pathname; };
const refusal = async (r: Response) => {
  const headers = Object.fromEntries([...r.headers].map(([k, v]) => [k, v.replace(/nonce-[^']+/g, "nonce-N")]));
  return JSON.stringify([r.status, headers, (await r.text()).replace(/nonce="[^"]+"/g, 'nonce="N"')]);
};
/** Names and slugs are remembered for 5 seconds; each test starts later than the last one's memory. */
const later = () => vi.setSystemTime(Date.now() + 6_000);

beforeAll(async () => {
  h = await createHarness();
  url = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: url, max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  for (const [k, v] of Object.entries({ ...env, APP_DATABASE_URL: url })) vi.stubEnv(k, v);
  vi.useFakeTimers({ toFake: ["Date"] });
  A = await clinic(); B = await clinic();
}, 120_000);
beforeEach(later);
afterAll(async () => {
  vi.useRealTimers(); vi.unstubAllEnvs();
  for (const p of [owner, app]) await p?.end();
  await h?.close();
});

describe("the table (DOM-4, DOM-7)", () => {
  it("the subdomain comes with the first publication, not before, and never goes to another clinic", async () => {
    const t = await draft("klinik-draf");
    expect((await h.admin.query(`select 1 from site_hostnames where tenant_id = $1`, [t])).rowCount).toBe(0);
    const publish = `update public_sites set state = 'unpublished', first_published_at = now() where tenant_id = $1`;
    await h.admin.query(publish, [t]);
    expect((await h.admin.query(`select kind, name, state from site_hostnames where tenant_id = $1`, [t])).rows).toEqual([{ kind: "sub", name: "klinik-draf", state: "active" }]);
    expect(await err(h.admin.query(`insert into site_hostnames (tenant_id, kind, name, state) values ($1, 'sub', 'klinik-draf', 'active')`, [tenant[A]]))).toMatch(/site_hostnames_sub_(name|tenant)_uidx/);
    expect(await err(h.admin.query(`update site_hostnames set state = 'removed', removed_at = now() where tenant_id = $1`, [t]))).toBe("site_hostnames_sub_check");
    expect(await err(h.admin.query(`update site_hostnames set tenant_id = $1 where name = 'klinik-draf'`, [tenant[A]]))).toBe("ERR_IMMUTABLE");
    expect(await err(h.admin.query(`delete from site_hostnames where name = 'klinik-draf'`))).toBe("ERR_IMMUTABLE");
    expect(await err(h.admin.query(`truncate site_hostnames`))).not.toBe("ok");
  });
  it("a slug that cannot be a subdomain is refused: reserved, too short, punycode; the two reserved lists are one", async () => {
    for (const [slug, code] of [["www", "ERR_SLUG_RESERVED"], ["cname", "ERR_SLUG_RESERVED"], ["booking", "ERR_SLUG_RESERVED"], ["ab", "ERR_SLUG_INVALID"], ["xn--klinik-9xa", "ERR_SLUG_INVALID"]]) {
      expect(await err(draft(slug)), slug).toBe(code);
    }
    const db = (await h.admin.query(`select public_site_reserved_slugs() as r`)).rows[0].r as string[];
    expect([...db].sort()).toEqual([...RESERVED_SEGMENTS].sort());
  });
  it("an own domain: only a real name that is not ours, proven before it is held, main only while active", async () => {
    for (const bad of ["klinikmu.id", "www.klinikmu.co.id", "co.id", "203.0.113.4", "Klinik.id", "klinik", `${"a".repeat(62)}.id`]) expect(await err(ownName(A, bad, "waiting", { proven: false })), bad).toBe("site_hostnames_own_check");
    expect(await err(ownName(A, "tanpa-bukti.id", "checking", { proven: false }))).toBe("site_hostnames_proven_check");
    expect(await err(ownName(A, "belum-aktif.id", "checking", { main: true }))).toBe("site_hostnames_main_check");
    await ownName(A, "rebutan.id", "waiting", { proven: false }); // two clinics may wait; the proof decides
    await ownName(B, "rebutan.id", "checking");
    expect(await err(h.admin.query(`update site_hostnames set proof_seen_at = now(), state = 'checking' where tenant_id = $1 and name = 'rebutan.id'`, [tenant[A]]))).toBe("site_hostnames_own_name_uidx");
  });
  it("the app reads no row: only the two functions, the second for the bound clinic alone", async () => {
    const as = <R,>(slug: string, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, { tenantId: tenant[slug], staffId: staff[slug], roles: ["owner"], allowedBranchIds: "*" }, fn);
    expect(await err(as(A, (db) => db.query(`select 1 from site_hostnames`)))).toMatch(/permission denied/);
    expect([await as(A, (db) => boundMainName(db)), await as(B, (db) => boundMainName(db))]).toEqual([{ kind: "sub", name: A }, { kind: "sub", name: B }]);
    expect((await app.query(`select site_main_name() as m`)).rows[0].m).toBeNull();
    const r = (await app.query(`select site_host_resolve('sub', $1) as r`, [A])).rows[0].r;
    expect(JSON.stringify(r)).not.toContain(tenant[A]); // no clinic id leaves
  });
});

describe("a clinic's own address (DOM-1, DOM-3)", () => {
  it("shows that clinic without the slug, with the page headers of a patient page", async () => {
    for (const [path, to] of [["/", ""], ["/booking", "/booking"], ["/perawatan", "/perawatan"], ["/robots.txt", "/robots.txt"]]) {
      const r = await ask(at(A), path);
      expect([r.status, rewritten(r)], path).toEqual([200, `/${A}${to}`]);
      expect(["cache-control", "cdn-cache-control", "vary", "x-content-type-options", "referrer-policy"].map((k) => r.headers.get(k)), path)
        .toEqual(["private, no-store", "no-store", "Cookie", "nosniff", "no-referrer"]);
      expect(r.headers.get("strict-transport-security")).toBe("max-age=31536000");
      expect(r.headers.get("x-robots-tag")).toBe("noindex, nofollow"); // not production
    }
    vi.stubEnv("DEPLOY_ENV", "production");
    expect((await ask(at(A))).headers.get("x-robots-tag")).toBeNull();
    vi.stubEnv("DEPLOY_ENV", undefined);
  });
  it("an item or a section this clinic does not show is the neutral 404, with the status a crawler believes", async () => {
    const unknown = await refusal(await ask(at(A), "/tidak-ada"));
    for (const path of ["/perawatan/tidak-ada", "/dokter/tidak-ada", "/cabang/tidak-ada", `/perawatan/facial-${tenant[B].replace(/-/g, "").slice(-10)}`]) expect(await refusal(await ask(at(A), path)), path).toBe(unknown);
    expect(unknown).toContain("Ke Beranda"); // S-site-2: the way back into this clinic's own site; an unknown clinic has none
    expect(await refusal(await ask(at("klinik-tidak-ada"), "/tidak-ada"))).not.toContain("Ke Beranda");
    expect((await ask(at(A), `/perawatan/facial-${tenant[A].replace(/-/g, "").slice(-10)}`)).status).toBe(200);
  });
  it("nothing a visitor sends changes the clinic: path, query, X-Forwarded-Host, cookies, B's pictures", async () => {
    for (const path of [`/${B}`, `/${B}/booking`, `/media/public/${B}/${"a".repeat(64)}.png`, `/api/v1/public/doctor-photo/${B}/dr-x`]) expect((await ask(at(A), path)).status, path).toBe(404);
    const r = await ask(at(A), `/booking?slug=${B}`, { headers: { "x-forwarded-host": at(B), forwarded: `host=${at(B)}`, cookie: `__Host-cd_pub_booking_intent=${B}` } });
    expect(rewritten(r)).toBe(`/${A}/booking`);
    const post = (host: string, slug?: string) => new NextRequest(`http://${host}/api/v1/public/pixel-consent${slug ? `?slug=${slug}` : ""}`, { method: "POST", headers: { host, origin: `http://${host}`, "x-forwarded-host": at(B) }, body: new FormData() });
    expect(await requestClinic(post(at(A)), app, { write: true })).toMatchObject({ slug: A });
    expect(await requestClinic(post(at(A), B), app, { write: true })).toBe(404);
    const photo = await handleDoctorPhotoGet(new NextRequest(`http://${at(A)}/x`, { headers: { host: at(A) } }), { slug: B, doctor: "dr-x" }, { db: app });
    expect(photo.status).toBe(404);
  });
  it("staff, console, webhook, aftercare and Server Actions do not exist there; a write only on the three public endpoints", async () => {
    for (const p of ["/masuk", "/pasien", "/kasir", "/vendor", "/vendor/tenant", "/api/auth/get-session", "/api/v1/webhooks/payment", "/aftercare/x", "/klinikmu", "/api/health", "/situs", "/.well-known/acme-challenge/x", "/.well-known/pki-validation/x.txt"]) {
      expect([(await ask(at(A), p)).status, (await ask(at(A), p, { method: "POST" })).status], p).toEqual([404, 404]);
    }
    expect((await ask(at(A), "/booking", { headers: { "next-action": "abc" } })).status).toBe(404);
    expect((await ask(at(A), "/booking", { method: "POST" })).status).toBe(404);
    expect((await ask(at(A), "/api/v1/public/booking/otp", { method: "POST" })).status).toBe(200);
  });
  it("a sibling clinic is a stranger: its page cannot write here, and nothing is asked of the database", async () => {
    const from = (headers: Record<string, string>) => handlePixelConsentPost(new NextRequest(`http://${at(A)}/api/v1/public/pixel-consent`, { method: "POST", headers: { host: at(A), ...headers }, body: new FormData() }),
      { db: { query: async () => { throw new Error("database touched"); } } as never });
    for (const headers of [{ origin: `http://${at(B)}`, "sec-fetch-site": "same-site" }, { origin: "null", "sec-fetch-site": "same-site" }, { origin: `https://${at(A)}` }, { origin: "http://booking.localhost" }, {}]) {
      expect((await from(headers as Record<string, string>)).status, JSON.stringify(headers)).toBe(403);
    }
  });
});

describe("a name nobody serves (DOM-2)", () => {
  it("unknown, waiting, checking, removed, reserved, our CNAME target, an IP address, 300 characters, another port, an unpublished or suspended clinic: the same answer", async () => {
    await ownName(A, "menunggu.id", "waiting", { proven: false }); await ownName(A, "diperiksa.id", "checking"); await ownName(A, "dilepas.id", "removed");
    const suspended = await clinic();
    await h.admin.query(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [tenant[suspended]]);
    const hosts = [at("tidak-ada"), "asing.example", "menunggu.id", "diperiksa.id", "dilepas.id", at("www"), at("booking"), `a.${at(A)}`, BASE, "203.0.113.9", "[::1]", `${"a".repeat(300)}.id`, `${at(A)}:8443`, at("klinik-draf"), at(suspended)];
    const answers = await Promise.all(hosts.map(async (x) => refusal(await ask(x, "/booking"))));
    expect(new Set(answers).size, JSON.stringify(hosts.map((x, i) => [x, answers.indexOf(answers[i])]))).toBe(1);
    expect(answers[0]).toContain("Halaman tidak ditemukan");
  });
  it("the names that cannot be a clinic are refused without a question to the database", () => {
    const cfg = { ...clinicSiteConfig(), cnameTarget: "cname.clinics.localhost" };
    for (const x of [null, "", "localhost", BASE, "app.localhost", "cname.clinics.localhost", at("www"), at("ab"), at("xn--a-1"), `x.${at(A)}`, "10.0.0.1", "a..id", "klinik_a.id", `${at(A)}:81`]) expect(clinicHostName(x, cfg), String(x)).toBeNull();
    expect(clinicHostName(`${at(A).toUpperCase()}.`, cfg)).toEqual({ kind: "sub", name: A });
  });
  it("one question per name in five seconds, also for a flood; an error is not remembered and is a 503, never a clinic", async () => {
    let asked = 0, broken = true;
    const db = { query: async (...a: [string, unknown[]]) => { asked++; if (broken) throw new Error("down"); return app.query(...a); } } as never;
    await expect(resolveHostName({ kind: "sub", name: A }, db)).rejects.toThrow("down");
    expect(await requestClinic(new NextRequest(`http://${at(A)}/`, { headers: { host: at(A) } }), db, { write: false })).toBe(503);
    broken = false; asked = 0;
    await Promise.all(Array.from({ length: 50 }, () => resolveHostName({ kind: "sub", name: A }, db)));
    expect(asked).toBe(1);
    later();
    await resolveHostName({ kind: "sub", name: A }, db);
    expect(asked).toBe(2);
    vi.stubEnv("APP_DATABASE_URL", "");
    const down = await ask(at(A));
    vi.stubEnv("APP_DATABASE_URL", url);
    expect([down.status, down.headers.get("cache-control"), (await down.text()).includes("Halaman belum bisa dibuka")]).toEqual([503, "no-store", true]);
  });
});

describe("the main address and the old one (DOM-6)", () => {
  it("the old address on the booking host leads to the clinic's own, with its path and query, and is never stored", async () => {
    const r = await ask("booking.localhost", `/${A}/booking?layanan=facial&sumber=perawatan`);
    expect([r.status, r.headers.get("location"), r.headers.get("cache-control")]).toEqual([308, `http://${at(A)}/booking?layanan=facial&sumber=perawatan`, "no-store"]);
    expect((await ask("booking.localhost", `/${A}`)).headers.get("location")).toBe(`http://${at(A)}/`);
    for (const p of ["/tidak-ada", "/klinik-draf", `/${A}/kasir`, `/${A}/booking/x`]) expect((await ask("booking.localhost", p)).status, p).toBe(404);
    expect((await ask("booking.localhost", `/${A}/booking`, { method: "POST" })).status).toBe(404);
  });
  it("with an own domain as main address the subdomain and the old one lead there; when it breaks the subdomain serves and the domain leads back for now", async () => {
    const id = await ownName(A, OWN, "active", { main: true });
    const own = await ask(OWN, "/perawatan");
    expect([rewritten(own), own.headers.get("strict-transport-security")]).toEqual([`/${A}/perawatan`, "max-age=604800"]);
    for (const [host, path] of [[at(A), "/perawatan?x=1"], ["booking.localhost", `/${A}/perawatan?x=1`]]) {
      const r = await ask(host, path);
      expect([r.status, r.headers.get("location")], host).toEqual([308, `http://${OWN}/perawatan?x=1`]);
    }
    expect((await ask(at(A), "/api/v1/public/booking/otp", { method: "POST" })).status).toBe(404); // a form only on the main address
    expect(await requestClinic(new NextRequest(`http://${at(A)}/`, { headers: { host: at(A) } }), app, { write: false })).toBe(404);
    const odd = await ask(at(A), "/_next/static/%E2%9C%93%20a%3Fb.js"); // the path is decoded on the way: a header takes only ASCII, and "?" stays a part of the name
    expect([odd.status, odd.headers.get("location")]).toEqual([308, `http://${OWN}/_next/static/%E2%9C%93%20a%3Fb.js`]);
    for (const p of ["//evil.example", "/%2f%2fevil.example", "/\\evil.example", "/perawatan/%0d%0aset-cookie:x"]) expect((await ask(at(A), `http://edge.internal${p}`)).status, p).toBe(404);
    await h.admin.query(`update site_hostnames set state = 'failed', reason = 'probe_failed', is_main = false where id = $1`, [id]);
    later();
    const back = await ask(OWN, "/perawatan");
    expect([back.status, back.headers.get("location"), back.headers.get("cache-control")]).toEqual([307, `http://${at(A)}/perawatan`, "no-store"]);
    expect(rewritten(await ask(at(A), "/perawatan"))).toBe(`/${A}/perawatan`);
    await h.admin.query(`update site_hostnames set state = 'removed', removed_at = now() where id = $1`, [id]);
    later();
    expect((await ask(OWN)).status).toBe(404);
  });
  it("no circle while one of two addresses remembers the old state, and a final dot is no second address", async () => {
    const id = await ownName(A, "www.klinik-putar.id", "active", { main: true });
    later();
    await ask("www.klinik-putar.id"); // remembered as main
    vi.setSystemTime(Date.now() + 3_000);
    expect((await ask(at(A))).status).toBe(308); // and the subdomain three seconds later, as leading there
    await h.admin.query(`update site_hostnames set state = 'failed', reason = 'probe_failed', is_main = false where id = $1`, [id]);
    vi.setSystemTime(Date.now() + 2_500);
    expect((await ask("www.klinik-putar.id")).headers.get("location")).toBe(`http://${at(A)}/`);
    expect((await ask(at(A))).status).toBe(200);
    await h.admin.query(`update site_hostnames set state = 'removed', removed_at = now() where id = $1`, [id]);
    const dot = await ask(`${at(A)}.`, "/perawatan?x=1");
    expect([dot.status, dot.headers.get("location")]).toEqual([308, `http://${at(A)}/perawatan?x=1`]);
    expect((await ask(`${at(A)}.`, "/api/v1/public/booking/otp", { method: "POST" })).status).toBe(404);
    expect(await requestClinic(new NextRequest(`http://${at(A)}/`, { method: "POST", headers: { host: `${at(A)}.`, origin: `http://${at(A)}.` } }), app, { write: true })).toBe(404);
  });
  it("the probe answers for a proven name only, with a code nobody can make without the secret", async () => {
    const id = await ownName(A, "uji-jalur.id", "checking");
    await ownName(A, "belum-terbukti.id", "waiting", { proven: false });
    const r = await ask("uji-jalur.id", `${PROBE_PATH}?n=${NONCE}`);
    expect([r.status, await r.text(), r.headers.get("cache-control")]).toEqual([200, probeAnswer(SECRET, NONCE, "uji-jalur.id", id), "no-store"]);
    for (const [host, q, method] of [[at(A), `?n=${NONCE}`, "GET"], ["belum-terbukti.id", `?n=${NONCE}`, "GET"], ["tidak-dikenal.id", `?n=${NONCE}`, "GET"], ["uji-jalur.id", "", "GET"], ["uji-jalur.id", "?n=pendek", "GET"], ["uji-jalur.id", `?n=${NONCE}`, "POST"]]) {
      expect((await ask(host, PROBE_PATH + q, { method })).status, `${host}${q}`).toBe(404);
    }
    expect((await ask("app.localhost", `${PROBE_PATH}?n=${NONCE}`)).status).toBe(404);
  });
});

describe("configuration (DOM-8) and links (DOM-9)", () => {
  const prod = { NODE_ENV: "production", APP_HOST: "app.klinik.test", BOOKING_HOST: "booking.klinik.test", VENDOR_HOST: "vendor.klinik.test", CLINIC_SITE_DOMAIN: "situs.test" };
  it("a configuration that cannot serve clinics stops the start", () => {
    expect(() => checkClinicSiteConfig(prod)).not.toThrow();
    expect(clinicSiteConfig(prod)).toMatchObject({ scheme: "https", adapter: "off", port: "" });
    for (const [bad, message] of [[{ CLINIC_SITE_DOMAIN: "" }, "CLINIC_SITE_DOMAIN"], [{ CLINIC_SITE_DOMAIN: "https://situs.test" }, "CLINIC_SITE_DOMAIN"], [{ CLINIC_SITE_DOMAIN: "klinik.test" }, "must not lie under"],
      [{ SITE_HOST: "beranda.situs.test" }, "reserved name"], [{ SITE_DOMAIN_ADAPTER: "mock" }, "refused in production"], [{ SITE_DOMAIN_ADAPTER: "auto" }, "must be off"],
      [{ SITE_DOMAIN_ADAPTER: "cloudflare" }, "needs CLINIC_CNAME_TARGET"], [{ SITE_PROBE_SECRET: "pendek" }, "32 characters"], [{ CLINIC_CNAME_TARGET: "cname.situs.test:443" }, "CLINIC_CNAME_TARGET"]] as const) {
      expect(() => checkClinicSiteConfig({ ...prod, ...bad }), JSON.stringify(bad)).toThrow(message);
    }
    expect(() => checkClinicSiteConfig({ ...prod, SITE_HOST: "www.situs.test" })).not.toThrow();
  });
  it("Turnstile: each slot has its own keys and a missing one is none, never another slot's", () => {
    const keys = { TURNSTILE_SITE_KEY: "a", TURNSTILE_SECRET_KEY: "b", TURNSTILE_SITE_KEY_2: "c" };
    expect([1, 2, 3].map((n) => turnstileKeys(n, keys))).toEqual([{ siteKey: "a", secret: "b" }, { siteKey: "c", secret: null }, { siteKey: null, secret: null }]);
  });
  it("one helper writes every address of a clinic: no page of the public site carries the slug in a link, and no other file builds one", () => {
    expect(siteUrl({ kind: "sub", name: "klinik-a" }, "/booking", prod)).toBe("https://klinik-a.situs.test/booking");
    expect(siteUrl({ kind: "own", name: "klinik-a.id" }, "/", prod)).toBe("https://klinik-a.id/");
    const src = join(import.meta.dirname, "../../src");
    const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
    const guilty = files.filter((f) => {
      const code = readFileSync(join(src, f), "utf8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
      return (f.startsWith("app/(public)") && /(href|location|action)\W{1,6}\/\$\{[^}]*slug\}/i.test(code))
        || (f !== "modules/public-site/hosts/index.ts" && /env\.CLINIC_SITE_DOMAIN|(https?:\/\/|\/\/)\$\{[^}]*(BOOKING_HOST|bookingHost)[^}]*\}\/\$\{[^}]*slug/i.test(code));
    });
    expect(guilty).toEqual([]);
  });
});
