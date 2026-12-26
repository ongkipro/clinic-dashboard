// Own domains of clinics (drizzle/0426, DOM-4 to DOM-7, DOM-10) on real PostgreSQL: the clinic asks, the worker looks through made-up eyes and a made-up
// Cloudflare, two people of KlinikMu confirm by hand. Every condition of DOM-5 is missing once; another clinic, another role and a double submit are refused.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { runCommand } from "../../src/lib/command";
import { assignRole, createMembership } from "../../src/modules/org/identity";
import { type DomainAdapter, ProviderError, type ProviderFacts } from "../../src/modules/public-site/domains/adapter";
import * as D from "../../src/modules/public-site/domains/db";
import { probeAnswer } from "../../src/modules/public-site/hosts";
import { readHome } from "../../src/modules/vendor/home/home";
import { bootstrapVendor, createVendorStaff } from "../../src/modules/vendor/staff/staff";
import { runSiteDomains, type SiteDomainsDeps } from "../../src/workers/site-domains";
import { createHarness, type Harness, testPool } from "../rls/harness";

const IP = "203.0.113.10", SECRET = "s".repeat(40);
let h: Harness, app: pg.Pool, desk: pg.Pool, owner: pg.Pool;
let n = 0;
type Clinic = { tenantId: string; owner: string; admin_pusat: string; marketing: string; finance: string; slug: string };
type Role = "owner" | "admin_pusat" | "marketing" | "finance";
type Person = { token: string; ip: string; acc: string };
let A: Clinic, B: Clinic, po: Person, po2: Person, sup: Person, aud: Person;

async function clinic(published = true): Promise<Clinic> {
  const k = ++n;
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Klinik Domain ${k}`]);
  const staff: Record<string, string> = {};
  for (const role of ["owner", "admin_pusat", "marketing", "finance"] as const) {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [role, `${role}-dom-${++n}@klinik-sintetis.test`])).rows[0].id;
    const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `${role} ${k}` });
    await assignRole(h.admin, { tenantId, staffId, role });
    staff[role] = staffId;
  }
  const slug = `klinik-domain-${k}`;
  await h.admin.query(`insert into public_sites (tenant_id, slug, state, first_published_at, brand_name, updated_by) values ($1, $2, $3, $4, 'Klinik Domain', $5)`,
    [tenantId, slug, published ? "unpublished" : "draft", published ? new Date() : null, staff.owner]);
  return { tenantId, slug, ...staff } as Clinic;
}
const as = <R,>(c: Clinic, role: Role, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, { tenantId: c.tenantId, staffId: c[role], roles: [role], allowedBranchIds: "*" }, fn);
const why = (p: Promise<unknown>) => p.then((r) => (typeof r === "string" && r ? r : "ok"), (e: Error) => /ERR_[A-Z_]+/.exec(e.message)?.[0] ?? e.message);
const row = async (id: string) => (await h.admin.query(`select * from site_hostnames where id = $1`, [id])).rows[0];
const main = async (c: Clinic) => (await as(c, "marketing", (db) => db.query(`select site_main_name() as m`))).rows[0].m.name as string;
const told = async (id: string) => (await h.admin.query(`select type from notifications where subject_id = $1 and recipient_role = 'owner' order by created_at, id`, [id])).rows.map((r) => r.type.replace("site_domain_", ""));

/** A world of its own: what DNS says, what Cloudflare says, whether the page opens. Only the names given here are looked at. */
type World = { fail?: "refused" | "retry"; proof?: "yes" | "no" | "error"; target?: "yes" | "no" | "error"; cf?: Partial<ProviderFacts> | "manual"; page?: boolean; says?: string; control?: boolean };
const calls: string[] = [];
async function look(ids: string[], w: World = {}): Promise<string[]> {
  await h.admin.query(`update site_hostnames set next_check_at = case when id = any ($1::uuid[]) then clock_timestamp() - interval '1 second' else clock_timestamp() + interval '1 day' end where kind = 'own' and next_check_at is not null`, [ids]);
  const facts = (id: string): ProviderFacts => ({ id, status: "active", ssl: "active", reason: null, ...(typeof w.cf === "object" ? w.cf : {}) });
  const adapter: DomainAdapter | null = w.cf === "manual" ? null : {
    create: async (name) => { calls.push(`create ${name}`); if (w.fail) throw new ProviderError(w.fail, "403"); return facts(`cf-${name}`); }, read: async (id) => facts(id), refresh: async (id) => { calls.push(`refresh ${id}`); if (w.fail) throw new ProviderError(w.fail, "403"); return facts(id); }, remove: async (id) => { calls.push(`remove ${id}`); if (w.fail) throw new ProviderError(w.fail, "403"); return true; } };
  const deps: SiteDomainsDeps = { adapter, target: "cname.klinikmu.test", secret: SECRET, control: async () => w.control ?? true, eyes: {
    proof: async () => w.proof ?? "yes", target: async () => w.target ?? "yes",
    probe: async (name, nonce) => (w.page === false ? null : w.says ? w.says : probeAnswer(SECRET, nonce, name, (await h.admin.query(`select id from site_hostnames where name = $1 and state <> 'removed' and proof_seen_at is not null`, [name])).rows[0]?.id ?? "")) } };
  expect((await runSiteDomains(app, deps)).code === "name_failed").toBe(false);
  return Promise.all(ids.map(async (id) => (await row(id)).state));
}
const turnstile = (id: string) => h.admin.query(`update site_hostnames set turnstile_ok_at = clock_timestamp() where id = $1`, [id]);
async function added(c: Clinic, shape: "www" | "booking" | "bare" = "www", wantMain = true) {
  const domain = `klinik-${++n}.co.id`;
  return { domain, ids: (await as(c, "owner", (db) => D.addDomain(db, domain, shape, wantMain))).ids };
}
async function live(c: Clinic, shape: "www" | "bare" = "www", wantMain = true) {
  const d = await added(c, shape, wantMain);
  await look(d.ids);
  for (const id of d.ids) await turnstile(id);
  expect(await look(d.ids)).toEqual(d.ids.map(() => "active"));
  return d;
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  desk = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 4 }, VENDOR_GROUP_ROLE);
  owner = testPool({ connectionString: h.ownerUrl(), max: 3 });
  const person = async (role: string): Promise<Person> => {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [`Tim ${role}`, `tim-dom-${++n}@klinikmu-sintetis.test`])).rows[0].id;
    const c = await owner.connect();
    try {
      if (role === "boot") await bootstrapVendor(c, acc, "Rani Pemilik", "203.0.113.0/24", "Kantor");
      else await createVendorStaff(c, { accountId: po.acc, ip: IP, mfaAt: new Date() }, acc, `Tim ${role}`, [role as "support"]);
    } finally { c.release(); }
    const token = `tok${randomBytes(16).toString("hex")}`;
    await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now())`, [acc, token]);
    return { token, ip: IP, acc };
  };
  po = await person("boot"); po2 = await person("platform_owner"); sup = await person("support"); aud = await person("vendor_auditor");
  A = await clinic(); B = await clinic();
});
afterAll(async () => {
  for (const p of [owner, desk, app]) await p?.end();
  await h?.close();
});

describe("the subdomain", () => {
  it("is checked while typing and fixed from the first publication on; a name of another clinic is never given", async () => {
    const c = await clinic(false);
    const check = (s: string) => as(c, "marketing", (db) => D.checkSlug(db, s));
    expect(await Promise.all([check(`bebas-${n}`), check(A.slug), check("www"), check("ab"), check("Klinik"), check(c.slug)])).toEqual(["free", "taken", "reserved", "invalid", "invalid", "free"]);
    expect(await why(as(c, "marketing", (db) => D.setSlug(db, "baru-dipilih")))).toBe("ok");
    expect((await as(c, "marketing", (db) => D.domainView(db))).slug).toBe("baru-dipilih");
    expect(await why(as(c, "owner", (db) => D.setSlug(db, B.slug)))).toBe("ERR_SLUG_TAKEN");
    expect(await why(as(A, "owner", (db) => D.setSlug(db, "ganti-nama")))).toBe("ERR_SLUG_IMMUTABLE");
    expect(await why(as(c, "finance", (db) => D.setSlug(db, "ganti-nama")))).toBe("ERR_FORBIDDEN");
  });
});

describe("the way to the main address", () => {
  it("proof, then Cloudflare, Turnstile and our own probe; each missing condition keeps the subdomain", async () => {
    const c = await clinic();
    const d = await added(c);
    const [id] = d.ids;
    calls.length = 0;
    expect(await look([id], { proof: "no" })).toEqual(["waiting"]);
    expect((await row(id)).reason).toBe("txt_missing");
    expect(calls).toEqual([]); // nothing exists at Cloudflare before the proof
    expect(await look([id])).toEqual(["checking"]);
    const steps: [World, string][] = [
      [{ target: "no" }, "cname_wrong"], [{ target: "error" }, "dns_error"], [{ cf: { status: "pending" } }, "certificate"], [{ cf: { ssl: "pending", reason: "caa" } }, "caa"],
      [{ cf: { ssl: "pending", reason: "certificate" } }, "certificate"], [{}, "turnstile"]];
    for (const [w, reason] of steps) {
      expect(await look([id], w)).toEqual(["checking"]);
      expect((await row(id)).reason).toBe(reason);
    }
    await turnstile(id);
    for (const w of [{ page: false }, { control: false }]) expect(await look([id], w)).toEqual(["checking"]);
    expect(await main(c)).toBe(c.slug);
    expect(await look([id])).toEqual(["active"]);
    expect(await main(c)).toBe(`www.${d.domain}`);
    expect(await told(id)).toEqual(["active"]);
  });
  it("three failed probes give the subdomain back at once, six good ones the domain; our own outage changes nothing", async () => {
    const c = await clinic();
    const { ids, domain } = await live(c);
    for (let i = 0; i < 5; i++) expect(await look(ids, { page: false, control: false })).toEqual(["active"]);
    expect(await look(ids, { page: false })).toEqual(["active"]);
    expect(await look(ids)).toEqual(["active"]); // the count starts again
    for (const want of ["active", "active", "failed"]) expect(await look(ids, { page: false, target: "no" })).toEqual([want]);
    expect((await row(ids[0])).reason).toBe("cname_wrong");
    expect(await main(c)).toBe(c.slug);
    expect(await told(ids[0])).toEqual(["active", "broken"]);
    const home = await readHome(desk, sup);
    expect(home.ok && home.data.queue.filter((m) => m.kind === "domain_look").length).toBe(1);
    for (let i = 0; i < 5; i++) expect(await look(ids)).toEqual(["failed"]);
    expect(await look(ids)).toEqual(["active"]);
    expect(await main(c)).toBe(`www.${domain}`);
    const settled = await h.admin.query(`select settled_at is not null as s from notifications where subject_id = $1 and type = 'site_domain_broken'`, ids);
    expect(settled.rows.every((r) => r.s)).toBe(true);
  });
  it("a broken domain is told again after six days and removed after seven; an unproven one after fourteen", async () => {
    const c = await clinic();
    const { ids } = await live(c);
    for (let i = 0; i < 3; i++) await look(ids, { page: false });
    await h.admin.query(`update site_hostnames set deadline_at = clock_timestamp() + interval '20 hours' where id = $1`, ids);
    for (let i = 0; i < 2; i++) await look(ids, { page: false });
    expect(await told(ids[0])).toEqual(["active", "broken", "broken"]);
    await h.admin.query(`update site_hostnames set deadline_at = clock_timestamp() - interval '1 second' where id = $1`, ids);
    expect(await look(ids, { page: false })).toEqual(["removed"]);
    calls.length = 0;
    await look(ids);
    expect(calls).toHaveLength(1); // taken away at Cloudflare too
    expect((await row(ids[0])).provider_deleted_at).not.toBeNull();
    const w = await added(c);
    await h.admin.query(`update site_hostnames set deadline_at = clock_timestamp() where id = $1`, w.ids);
    expect(await look(w.ids, { proof: "no" })).toEqual(["removed"]);
    expect(await told(w.ids[0])).toEqual(["ended"]);
  });
  it("waiting for KlinikMu never uses up the clinic's time; the clinic's own fault does, and Periksa Lagi starts again", async () => {
    const d = await added(await clinic());
    await look(d.ids);
    const late = () => h.admin.query(`update site_hostnames set deadline_at = clock_timestamp() where id = $1`, d.ids);
    await late();
    expect(await look(d.ids)).toEqual(["checking"]);
    expect((await row(d.ids[0])).deadline_at.getTime()).toBeGreaterThan(Date.now() + 6.9 * 86_400_000); // the whole time is left after our wait
    expect(await look(d.ids, { target: "no" })).toEqual(["checking"]);
    await late();
    expect(await look(d.ids, { target: "no" })).toEqual(["failed"]);
    const c = { ...A, tenantId: (await row(d.ids[0])).tenant_id, owner: (await row(d.ids[0])).created_by };
    expect(await why(as(c, "owner", (db) => D.checkDomainNow(db, d.ids[0])))).toBe("ok");
    expect((await row(d.ids[0])).state).toBe("checking");
    expect(await why(as(c, "owner", (db) => D.checkDomainNow(db, d.ids[0])))).toBe("ERR_RATE_LIMITED");
  });
  it("the bare domain is the main one, its www stands beside it with the same proof; back to the subdomain and removal act at once", async () => {
    const c = await clinic();
    const d = await live(c, "bare");
    const [bare, www] = await Promise.all(d.ids.map(row));
    expect([bare.name, www.name, bare.is_main, www.is_main, bare.proof === www.proof]).toEqual([d.domain, `www.${d.domain}`, true, false, true]);
    expect(await as(c, "admin_pusat", (db) => D.setMainDomain(db, null))).toBe("sub");
    expect(await main(c)).toBe(c.slug);
    expect(await as(c, "owner", (db) => D.setMainDomain(db, d.ids[0]))).toBe("now");
    expect(await main(c)).toBe(d.domain);
    await as(c, "owner", (db) => D.removeDomain(db, d.ids[0]));
    expect(await Promise.all(d.ids.map(async (id) => (await row(id)).state))).toEqual(["removed", "removed"]);
    expect(await main(c)).toBe(c.slug);
  });
  it("a second domain replaces the first only when it works", async () => {
    const c = await clinic();
    const first = await live(c);
    const second = await added(c);
    expect(await main(c)).toBe(`www.${first.domain}`);
    await look(second.ids); await turnstile(second.ids[0]); await look(second.ids);
    expect(await main(c)).toBe(`www.${second.domain}`);
    expect(await why(added(c))).toBe("ERR_DOMAIN_LIMIT");
  });
});

describe("what stays at Cloudflare, and who is main (h-check-routing)", () => {
  it("a name taken over by its next clinic is not deleted at Cloudflare with the first one's leftovers", async () => {
    const a = await clinic(), b = await clinic();
    const d = await live(a);
    await as(a, "owner", (db) => D.removeDomain(db, d.ids[0]));
    const [next] = (await as(b, "owner", (db) => D.addDomain(db, d.domain, "www", true))).ids;
    await look([next]); await look([next]); // proven, and Cloudflare gives the hostname that is already there
    expect((await row(next)).provider_id).toBe((await row(d.ids[0])).provider_id);
    calls.length = 0;
    await look([d.ids[0]]);
    expect(calls.filter((x) => x.startsWith("remove"))).toEqual([]);
    expect((await row(d.ids[0])).provider_deleted_at).not.toBeNull();
    await as(b, "owner", (db) => D.removeDomain(db, next));
    await look([next]);
    expect(calls.filter((x) => x.startsWith("remove"))).toHaveLength(1); // the last holder's end does take it away
  });
  it("in one round the new clinic takes the hostname over, whatever order the names come in", async () => {
    const a = await clinic(), b = await clinic();
    const d = await live(a);
    await as(a, "owner", (db) => D.removeDomain(db, d.ids[0]));
    const [next] = (await as(b, "owner", (db) => D.addDomain(db, d.domain, "www", true))).ids;
    await look([next]);
    calls.length = 0;
    await look([next, d.ids[0]]);
    expect(calls.map((x) => x.split(" ")[0])).toEqual(["create"]);
    // the claim that waited longer than the one that was proven first (its id is the smaller one)
    const [c, e] = [await clinic(), await clinic()], domain = `klinik-${++n}.co.id`;
    const [early] = (await as(e, "owner", (db) => D.addDomain(db, domain, "www", true))).ids, [late] = (await as(c, "owner", (db) => D.addDomain(db, domain, "www", true))).ids;
    await look([late]); await look([late]);
    await as(c, "owner", (db) => D.removeDomain(db, late));
    await look([early]);
    calls.length = 0;
    await look([early, late]);
    expect(calls).toEqual([`create www.${domain}`]);
  });
  it("a hostname gone at Cloudflare is made again; a moved or timed-out one starts again when somebody asked or the record is back", async () => {
    const c = await clinic();
    const d = await added(c);
    await look(d.ids); await look(d.ids, { cf: { status: "pending" } });
    await look(d.ids, { cf: { status: "gone" } });
    expect(await row(d.ids[0])).toMatchObject({ provider_id: null, reason: "certificate" });
    calls.length = 0;
    const moved = { target: "no", cf: { status: "moved" } } as const;
    await look(d.ids, moved);
    expect(calls).toEqual([`create www.${d.domain}`]);
    await look(d.ids, moved);
    expect(calls).toHaveLength(1);
    await as(c, "owner", (db) => D.checkDomainNow(db, d.ids[0]));
    await look(d.ids, moved);
    expect(calls[1]).toMatch(/^refresh /);
    await look(d.ids, moved);
    expect(calls).toHaveLength(2);
    const hour = () => h.admin.query(`update site_hostnames set provider_restarted_at = provider_restarted_at - interval '1 hour' where id = $1`, d.ids);
    await hour();
    await look(d.ids, { ...moved, target: "yes" }); // the record is back
    await look(d.ids, { ...moved, target: "yes" });
    expect(calls).toHaveLength(3); // once an hour, not in every round
    await hour();
    await look(d.ids, { ...moved, target: "yes", fail: "retry" }); // Cloudflare never got this one: again in the next round
    calls.pop();
    await look(d.ids, { cf: { ssl: "failed", reason: "certificate" } }); // the certificate timed out before the record was there
    expect(calls).toHaveLength(4);
  });
  it("a domain that was replaced does not take the main address back when it recovers", async () => {
    const c = await clinic();
    const first = await live(c), second = await live(c);
    expect(await main(c)).toBe(`www.${second.domain}`);
    for (let i = 0; i < 3; i++) await look(first.ids, { page: false });
    for (let i = 0; i < 6; i++) await look(first.ids);
    expect((await row(first.ids[0])).state).toBe("active");
    expect(await main(c)).toBe(`www.${second.domain}`);
  });
  it("the present main address returns after a fault while the chosen next one still waits", async () => {
    const c = await clinic();
    const first = await live(c), second = await added(c, "www", false);
    expect(await as(c, "owner", (db) => D.setMainDomain(db, second.ids[0]))).toBe("later");
    for (let i = 0; i < 3; i++) await look(first.ids, { page: false });
    for (let i = 0; i < 6; i++) await look(first.ids);
    expect(await main(c)).toBe(`www.${first.domain}`);
  });
  it("a domain that recovers leaves the wish for the next one as it is", async () => {
    const c = await clinic();
    const first = await live(c), second = await added(c);
    for (let i = 0; i < 3; i++) await look(first.ids, { page: false });
    await as(c, "owner", (db) => D.setMainDomain(db, first.ids[0]));
    for (let i = 0; i < 6; i++) await look(first.ids);
    expect(await as(c, "owner", (db) => D.setMainDomain(db, second.ids[0]))).toBe("later");
    for (let i = 0; i < 3; i++) await look(first.ids, { page: false });
    for (let i = 0; i < 6; i++) await look(first.ids);
    expect(await main(c)).toBe(`www.${first.domain}`);
    await look(second.ids); await turnstile(second.ids[0]); await look(second.ids);
    expect(await main(c)).toBe(`www.${second.domain}`);
  });
  it("the latest wish for the main address wins, also when both domains were broken in between", async () => {
    const c = await clinic();
    const first = await live(c, "www", false), second = await live(c);
    const down = async (ids: string[]) => { for (let i = 0; i < 3; i++) await look(ids, { page: false }); };
    const up = async (ids: string[]) => { for (let i = 0; i < 6; i++) await look(ids); };
    await down(first.ids);
    expect(await as(c, "owner", (db) => D.setMainDomain(db, first.ids[0]))).toBe("later");
    await down(second.ids);
    await up(first.ids);
    expect(await main(c)).toBe(`www.${first.domain}`);
    await up(second.ids);
    expect((await row(second.ids[0])).state).toBe("active");
    expect(await main(c)).toBe(`www.${first.domain}`);
  });
  it("what Cloudflare refuses is asked again after an hour, or a day for a removed name, not in every round", async () => {
    const c = await clinic(), { ids } = await added(c);
    await look(ids);
    calls.length = 0;
    await look(ids, { fail: "refused" }); await look(ids, { fail: "refused" });
    expect(calls).toHaveLength(1);
    expect((await row(ids[0])).reason).toBe("turnstile");
    await h.admin.query(`update site_hostnames set provider_checked_at = provider_checked_at - interval '61 minutes' where id = $1`, ids);
    await look(ids);
    expect(calls).toHaveLength(2);
    expect((await row(ids[0])).provider_error).toBeNull();
    await as(c, "owner", (db) => D.removeDomain(db, ids[0]));
    await look(ids, { fail: "refused" });
    expect((await row(ids[0])).next_check_at.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
  });
  it("a late refusal does not count against a hostname that two people made by hand", async () => {
    const { ids } = await added(await clinic());
    await look(ids);
    await h.admin.query(`update site_hostnames set provider_id = 'hand', provider_status = 'active', provider_ssl_status = 'active' where id = $1`, ids);
    await D.observeDomain(app, ids[0], { target: "yes", provider_error: "refused_403" });
    expect((await row(ids[0])).provider_error).toBeNull();
  });
  it("a domain comes back only with hostname and certificate active, as the first time", async () => {
    const c = await clinic();
    const { ids, domain } = await live(c);
    for (let i = 0; i < 3; i++) await look(ids, { page: false });
    for (let i = 0; i < 7; i++) expect(await look(ids, { cf: { ssl: "pending" } })).toEqual(["failed"]);
    expect(await main(c)).toBe(c.slug);
    expect(await look(ids)).toEqual(["active"]);
    expect(await main(c)).toBe(`www.${domain}`);
  });
  it("our own outage neither fails nor ends a setup, and a setup that failed goes on by itself once it works", async () => {
    const c = await clinic();
    const { ids } = await added(c);
    const late = () => h.admin.query(`update site_hostnames set deadline_at = clock_timestamp() where id = $1`, ids);
    await look(ids); await turnstile(ids[0]); await late();
    expect(await look(ids, { control: false })).toEqual(["checking"]);
    expect((await row(ids[0])).reason).toBeNull();
    expect(await look(ids, { control: false, target: "error" })).toEqual(["checking"]);
    expect(await look(ids, { page: false })).toEqual(["failed"]);
    await late();
    expect(await look(ids, { control: false })).toEqual(["failed"]);
    expect(await look(ids)).toEqual(["checking"]);
    expect(await look(ids)).toEqual(["active"]);
  });
  it("an old answer of Cloudflare does not fail a setup that was asked for again", async () => {
    const c = await clinic();
    const { ids } = await added(c);
    await look(ids);
    expect(await look(ids, { cf: { status: "blocked" } })).toEqual(["failed"]);
    await h.admin.query(`update site_hostnames set warned_at = clock_timestamp() where id = $1`, ids);
    await as(c, "owner", (db) => D.checkDomainNow(db, ids[0]));
    expect(await look(ids, { cf: "manual" })).toEqual(["checking"]);
    expect(await look(ids, { cf: { status: "blocked" } })).toEqual(["failed"]);
    expect((await row(ids[0])).warned_at).toBeNull();
  });
  it("with every Turnstile widget full a domain waits, and goes on when there is room", async () => {
    const c = await clinic(), d = await added(c);
    await h.admin.query(`insert into site_hostnames (tenant_id, kind, name, domain, state, reason, proof, proof_seen_at, turnstile_slot, created_by)
      select $1, 'own', x, x, 'checking', 'turnstile', repeat('p', 32), now(), s, $2 from generate_series(1, 20) s, generate_series(1, 10) k, lateral (select 'penuh-' || s || '-' || k || '.id' as x) y`, [B.tenantId, B.owner]);
    await look(d.ids);
    const list = await D.consoleDomains(desk, { token: sup.token, ip: IP });
    expect(list.ok && list.data.rows.find((r) => r.id === d.ids[0])?.step).toBe("look");
    expect(await D.consoleDomainStep(desk, { token: sup.token, ip: IP }, d.ids[0], "record", "all", null)).toMatchObject({ ok: false, reason: "domain_moved" });
    await turnstile(d.ids[0]);
    expect(await look(d.ids)).toEqual(["checking"]);
    expect(await row(d.ids[0])).toMatchObject({ turnstile_slot: null, reason: "turnstile" });
    await h.admin.query(`update site_hostnames set state = 'removed', removed_at = now(), next_check_at = null where name like 'penuh-%'`);
    expect(await look(d.ids)).toEqual(["active"]);
    expect((await row(d.ids[0])).turnstile_slot).toBeGreaterThan(0);
  });
  it("what one person recorded at Cloudflare is cleaned up when the domain ends before the second one confirmed", async () => {
    const c = await clinic(), d = await added(c);
    await look(d.ids, { cf: "manual" });
    expect(await D.consoleDomainStep(desk, { token: sup.token, ip: IP }, d.ids[0], "record", "all", null)).toMatchObject({ ok: true });
    await as(c, "owner", (db) => D.removeDomain(db, d.ids[0]));
    const list = await D.consoleDomains(desk, { token: sup.token, ip: IP });
    expect(list.ok && list.data.rows.find((r) => r.id === d.ids[0])?.step).toBe("clean");
  });
  it("a page that does not know our secret is not ours, whatever word it answers", async () => {
    const { ids } = await live(await clinic());
    for (const want of ["active", "active", "failed"]) expect(await look(ids, { says: "mock" })).toEqual([want]);
  });
  it("a broken domain is not ended in a round in which our own address does not answer", async () => {
    const { ids } = await live(await clinic());
    for (let i = 0; i < 3; i++) await look(ids, { page: false });
    await h.admin.query(`update site_hostnames set deadline_at = clock_timestamp() - interval '1 second' where id = $1`, ids);
    expect(await look(ids, { control: false })).toEqual(["failed"]);
    expect(await look(ids, { page: false })).toEqual(["removed"]);
  });
});

describe("other clinics, roles and repeats", () => {
  it("two clinics may wait for one name; the proof decides, and a removed name needs a new one", async () => {
    const d = await added(A);
    const b = (await as(B, "owner", (db) => D.addDomain(db, d.domain, "www", true))).ids;
    expect((await row(b[0])).proof).not.toBe((await row(d.ids[0])).proof);
    expect(await look(d.ids)).toEqual(["checking"]);
    expect(await look(b, { proof: "no" })).toEqual(["waiting"]);
    expect(await look(b)).toEqual(["waiting"]); // even with a proof the name is held
    expect((await row(b[0])).reason).toBe("name_taken");
    expect(await why(as(await clinic(), "owner", (db) => D.addDomain(db, d.domain, "www", true)))).toBe("ERR_DOMAIN_TAKEN");
    const old = (await row(d.ids[0])).proof;
    await as(A, "owner", (db) => D.removeDomain(db, d.ids[0]));
    const again = (await as(A, "owner", (db) => D.addDomain(db, d.domain, "www", true))).ids;
    expect((await row(again[0])).proof).not.toBe(old);
    await as(A, "owner", (db) => D.removeDomain(db, again[0]));
    await as(B, "owner", (db) => D.removeDomain(db, b[0]));
  });
  it("another clinic's domain is not found, other roles are refused, Marketing reads only", async () => {
    const d = await added(A);
    const [id] = d.ids;
    for (const act of [D.checkDomainNow, D.setMainDomain, D.removeDomain]) expect(await why(as(B, "owner", (db) => act(db, id)))).toBe("ERR_NOT_FOUND");
    expect(JSON.stringify(await as(B, "owner", (db) => D.domainView(db)))).not.toContain(d.domain);
    for (const act of [D.checkDomainNow, D.setMainDomain, D.removeDomain]) expect(await why(as(A, "marketing", (db) => act(db, id)))).toBe("ERR_FORBIDDEN");
    expect((await as(A, "marketing", (db) => D.domainView(db))).rows.map((r) => r.id)).toContain(id);
    expect(await why(as(A, "finance", (db) => D.domainView(db)))).toBe("ERR_FORBIDDEN");
    for (const act of [(db: pg.PoolClient): Promise<unknown> => D.dueDomains(db, 5), (db: pg.PoolClient): Promise<unknown> => D.observeDomain(db, id, { proof: "yes" })]) expect(await why(as(A, "owner", act))).toBe("ERR_FORBIDDEN");
    expect(await why(as(A, "owner", (db) => db.query(`select * from site_hostnames`)))).toContain("permission denied");
    await as(A, "owner", (db) => D.removeDomain(db, id));
  });
  it("a double submit adds one domain; names of KlinikMu, suffixes and an unpublished clinic are refused", async () => {
    const domain = `ganda-${++n}.com`;
    const go = () => as(A, "owner", (db) => runCommand(db, { command: "site_domain_add", key: `dom-${domain}-000000000000`, body: { domain } }, async (d) => ({ ids: (await D.addDomain(d, domain, "www", false)).ids })));
    const [x, y] = await Promise.all([go(), go()]);
    expect(x.ok && y.ok && x.result.ids[0] === y.result.ids[0]).toBe(true);
    expect((await h.admin.query(`select count(*)::int as n from site_hostnames where domain = $1`, [domain])).rows[0].n).toBe(1);
    if (x.ok) await as(A, "owner", (db) => D.removeDomain(db, x.result.ids[0]));
    for (const bad of ["klinikmu.id", "co.id", "10.0.0.1", "Klinik.com"]) expect(await why(as(A, "owner", (db) => D.addDomain(db, bad, "www", true)))).toBe("ERR_INVALID_INPUT");
    expect(await why(as(await clinic(false), "owner", (db) => D.addDomain(db, "baru.com", "www", true)))).toBe("ERR_DOMAIN_SITE");
  });
  it("a clinic that closes loses its domains and keeps its subdomain", async () => {
    const c = await clinic();
    const d = await live(c);
    await h.admin.query(`alter table tenants_registry disable trigger user`).then(() => h.admin.query(`alter table tenants_registry enable trigger tenants_registry_site_domains`));
    await h.admin.query(`update tenants_registry set lifecycle_state = 'closed' where id = $1`, [c.tenantId]);
    await h.admin.query(`alter table tenants_registry enable trigger user`);
    expect(await row(d.ids[0])).toMatchObject({ state: "removed", reason: "clinic_closed", is_main: false });
    expect((await h.admin.query(`select state from site_hostnames where tenant_id = $1 and kind = 'sub'`, [c.tenantId])).rows).toEqual([{ state: "active" }]);
  });
});

describe("by hand, in the console", () => {
  const step = async (p: Person, id: string, s: D.ConsoleStep, scope: "all" | "turnstile" | null = null, reason: string | null = null) => {
    const r = await D.consoleDomainStep(desk, p, id, s, scope, reason);
    return r.ok ? "ok" : (r.reason ?? r.code);
  };
  it("one records, another confirms; only then the domain goes on; the auditor reads nothing", async () => {
    const c = await clinic();
    const { ids: [id] } = await added(c);
    expect(await step(sup, id, "record", "all")).toBe("domain_moved"); // no proof yet: nothing to make at Cloudflare
    expect(await look([id], { cf: "manual" })).toEqual(["checking"]);
    expect(await look([id], { cf: "manual" })).toEqual(["checking"]);
    expect((await row(id)).reason).toBe("turnstile");
    expect(await step(sup, id, "confirm")).toBe("domain_moved");
    expect(await step(sup, id, "record", "all")).toBe("ok");
    expect(await step(sup, id, "record", "all")).toBe("domain_moved");
    expect(await step(sup, id, "confirm", "all")).toBe("domain_same_person");
    expect(await look([id], { cf: "manual" })).toEqual(["checking"]); // one person is not enough
    expect(await step(po, id, "confirm", "all")).toBe("ok");
    expect(await look([id], { cf: "manual" })).toEqual(["active"]);
    expect(await step(aud, id, "retry")).toBe("role_not_held");
    const list = await D.consoleDomains(desk, aud);
    expect(list.ok).toBe(false);
    // stop: with a reason, by Pemilik Platform or Dukungan; then it is taken away at Cloudflare by hand
    expect(await step(po2, id, "stop")).toBe("invalid_input");
    expect(await step(po2, id, "stop", null, "Domain dipakai pihak lain")).toBe("ok");
    expect(await main(c)).toBe(c.slug);
    const mine = async () => { const l = await D.consoleDomains(desk, po); return l.ok ? l.data.rows.find((r) => r.id === id) : undefined; };
    expect(await mine()).toMatchObject({ state: "removed", reason: "stopped", step: "clean", stop_note: "Domain dipakai pihak lain" });
    expect(await step(po, id, "clean")).toBe("ok");
    expect((await mine())!.step).toBeNull();
    const log = await h.admin.query(`select action, outcome from vendor_actions where tenant_id = $1 and action like 'domain_%' and outcome = 'success' order by seq`, [c.tenantId]);
    expect(log.rows.map((r) => r.action)).toEqual(["domain_record", "domain_confirm", "domain_stop", "domain_clean"]);
  });
  it("the second person confirms what the screen showed, not what was recorded in the meantime", async () => {
    const { ids: [id] } = await added(await clinic());
    await look([id], { cf: "manual" });
    expect(await step(sup, id, "record", "turnstile")).toBe("ok");
    expect(await step(sup, id, "undo")).toBe("ok");
    expect(await step(sup, id, "record", "all")).toBe("ok");
    expect(await step(po, id, "confirm", "turnstile")).toBe("domain_moved");
    expect((await row(id)).hand_ok_by).toBeNull();
    expect(await step(po, id, "confirm", "all")).toBe("ok");
  });
});
