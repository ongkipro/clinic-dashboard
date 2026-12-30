// HYG-AUDIT-94 (0185, RES2-20, §3.3.4; DEC-219): Ajukan Demo applications from KlinikMu's site.
// - site_demo_application_submit (clinic_app, unbound only): every field validated and length-limited, the first bad one named
//   (Email a plain address only, the same pattern as the table check; no control character, bidi mark or other invisible
//   character in free text, the emoji joiners U+200C and U+200D excepted); the
//   consent time and privacy policy version stored; a keyed hash of the address's quota key for the quota (5 per key per 24 h, 100
//   per hour from everyone; an IPv6 address counts by its /64), never the address; refused while a tenant context is bound.
// - The endpoint (POST /api/v1/site/ajukan-demo, against this file's database) refuses a missing or other privacy policy version
//   with galat=versi and stores nothing; no call leaves the process (Turnstile unconfigured, fetch stubbed to throw).
// - No anonymous, tenant or console read of the tables: only the vendor_console_* entry points, for platform_owner and onboarding;
//   support, vendor finance and the vendor auditor are refused and logged; the IP hash is never returned.
// - vendor_console_demo_application_set: 10-minute step-up, a state change and/or a note, a stale view refused, every outcome logged,
//   each accepted change one history row.
// Synthetic data only (MIG-2): every name, number and address below is invented (TEST-NET addresses).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SITE_PRIVACY_VERSION } from "../../src/app/klinikmu/_site";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, EXECUTOR_GROUP_ROLE, OPERATOR_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { hmacHex } from "../../src/modules/public-site/booking/db";
import { clearDemoApplication, clearDueDemoApplications, tellDemoApplication, type DemoApplicationInput, demoApplication, demoApplications, setDemoApplication, submitDemoApplication } from "../../src/modules/vendor/demo/demo";
import { CLEARED_WHATSAPP, pastKeep } from "../../src/modules/vendor/demo/labels";
import { bootstrapVendor, createVendorStaff, type VendorCaller } from "../../src/modules/vendor/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";

// The site endpoint runs against this file's database: its app pool is the test's clinic_app pool.
const routeDb = vi.hoisted(() => ({ pool: undefined as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => routeDb.pool }));
const { POST } = await import("../../src/app/api/v1/site/ajukan-demo/route");

let h: Harness;
let consoleDb: pg.Pool;
let appDb: pg.Pool;
let bare: pg.Pool;
let n = 0;
const IP = "203.0.113.10";
const ENV = { DEPLOY_ENV: "local" }; // the synthetic HMAC key outside production (no secret in tests)
const VERSION = "2026-12-25";
const caller = (accountId: string): VendorCaller => ({ accountId, ip: IP, mfaAt: new Date() });
async function account(): Promise<string> {
  return (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, true) returning id`, [`demo-${++n}@vendor-sintetis.test`])).rows[0].id as string;
}
async function session(acc: string, mfaAgo = "0 minutes"): Promise<string> {
  const tok = `tok${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now() - $3::interval)`, [acc, tok, mfaAgo]);
  return tok;
}
const as = (token: string) => ({ token, ip: IP });
const lastAction = async () => (await h.admin.query(`select action, outcome, reason_code, object_id, acting_role from vendor_actions order by seq desc limit 1`)).rows[0];
const actions = async () => (await h.admin.query(`select count(*)::int n from vendor_actions`)).rows[0].n as number;
const row = async (id: string) => (await h.admin.query(`select * from site_demo_applications where id = $1`, [id])).rows[0];
const newest = async () => (await h.admin.query(`select * from site_demo_applications order by created_at desc, id desc limit 1`)).rows[0];
const hex64 = () => randomBytes(32).toString("hex");

const valid = (over: Partial<DemoApplicationInput> = {}): DemoApplicationInput => ({
  name: "  Ani Sintetis ", role: "owner", clinic: "Klinik Cantik Sintetis", city: "Kota Sintetis", branches: "2-3", whatsapp: "+6281234567890",
  email: " Ani@Klinik-Sintetis.TEST ", system: "Lembar kerja", notes: "Ingin melihat jadwal dan kasir.\nDua cabang.", consent: true, ...over,
});
// Another application each time: the same one sent again within a day is kept once (0438).
let nth = 0;
const other = () => valid({ clinic: `Klinik Sintetis Lain ${++nth}` });
// The definer called directly (clinic_app), with every argument in order: source, name, role, clinic, city, branches, whatsapp, email,
// system, notes, consent, privacy version, ip hash.
type Args = [string | null, string | null, string | null, string | null, string | null, string | null, string | null, string | null, string | null, string | null, boolean | null, string | null, string | null];
const args = (over: Partial<Record<number, unknown>> = {}): Args => {
  const a: Args = ["situs", "Ani Sintetis", "owner", "Klinik Cantik Sintetis", "Kota Sintetis", "1", "+6281234567890", null, null, null, true, VERSION, hex64()];
  for (const [i, v] of Object.entries(over)) (a as unknown[])[Number(i)] = v;
  return a;
};
const NOTE_1000 = `${"baris\n".repeat(165)}\tabcdefghi`;
// The exact Email pattern of drizzle/0185 (the table check and the definer).
const EMAIL_RE = "^[a-z0-9._+-]+@([a-z0-9-]+\\.)+[a-z]{2,}$";
// Bidi marks, overrides and isolates, the zero-width space, the line and paragraph separators, the word joiner and invisible
// operators, and the BOM: refused in free text like control characters. The joiners U+200C and U+200D are accepted (emoji are
// built with U+200D).
const INVISIBLE = [0x061c, 0x200b, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff]
  .map((c) => String.fromCodePoint(c));
const SUBMIT = `select site_demo_application_submit($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`;
const submitRaw = (a: Args, db: pg.Pool | pg.ClientBase = appDb) => db.query(SUBMIT, a);

let PO: string; let ONB: string; let SUP: string; let FIN: string; let AUD: string;
let poTok: string; let onbTok: string; let supTok: string; let finTok: string; let audTok: string;
let poStaff: string;
let tenantA: string;
const clinicOwner = () => ({ tenantId: tenantA, allowedBranchIds: "*" as const, roles: ["owner"] });

beforeAll(async () => {
  h = await createHarness();
  consoleDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 3 }, VENDOR_GROUP_ROLE);
  appDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 3 });
  bare = testPool({ connectionString: h.urlAs(await h.createLoginRole("")), max: 1 }); // PUBLIC only
  const op = testPool({ connectionString: h.ownerUrl(), max: 1 });
  const c = await op.connect();
  try {
    PO = await account();
    poStaff = await bootstrapVendor(c, PO, "Rani Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
    ONB = await account(); SUP = await account(); FIN = await account(); AUD = await account();
    await createVendorStaff(c, caller(PO), ONB, "Oki Onboarding", ["onboarding"]);
    await createVendorStaff(c, caller(PO), SUP, "Sari Dukungan", ["support"]);
    await createVendorStaff(c, caller(PO), FIN, "Fajar Keuangan", ["vendor_finance"]);
    await createVendorStaff(c, caller(PO), AUD, "Ayu Auditor", ["vendor_auditor"]);
  } finally {
    c.release();
    await op.end();
  }
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Sintetis A', 'emkm')`, [t]);
  tenantA = t;
  routeDb.pool = appDb;
  poTok = await session(PO); onbTok = await session(ONB); supTok = await session(SUP); finTok = await session(FIN); audTok = await session(AUD);
});
afterAll(async () => {
  await bare?.end();
  await appDb?.end();
  await consoleDb?.end();
  await h?.close();
});

describe("site_demo_application_submit (the public write)", () => {
  it("stores one application: trimmed fields, lower-case email, consent time = submission time, the policy version, state Baru", async () => {
    expect(await submitDemoApplication(appDb, valid(), "198.51.100.23", VERSION, ENV)).toEqual({ ok: true });
    const a = await newest();
    expect(a).toMatchObject({
      source: "situs", contact_name: "Ani Sintetis", contact_role: "owner", clinic_name: "Klinik Cantik Sintetis", city: "Kota Sintetis",
      branch_band: "2-3", whatsapp: "+6281234567890", email: "ani@klinik-sintetis.test", current_system: "Lembar kerja",
      notes: "Ingin melihat jadwal dan kasir.\nDua cabang.", privacy_version: VERSION, state: "baru",
    });
    expect(a.consent_at).toEqual(a.created_at);
    expect(a.state_changed_at).toEqual(a.created_at);
    expect(Math.abs(new Date(a.created_at).getTime() - Date.now())).toBeLessThan(60_000);
    // Optional fields left empty are stored as nothing, not as empty text.
    expect(await submitDemoApplication(appDb, valid({ email: " ", system: "", notes: "  " }), "198.51.100.24", VERSION, ENV)).toEqual({ ok: true });
    expect(await newest()).toMatchObject({ email: null, current_system: null, notes: null });
  });

  it("keeps a keyed one-way hash of the address, never the address: not its plain SHA-256, not the booking hash", async () => {
    await submitDemoApplication(appDb, other(), "198.51.100.77", VERSION, ENV);
    const a = await newest();
    expect(a.ip_hash).toBe(hmacHex("site_demo_ip:198.51.100.77", ENV));
    expect(a.ip_hash).not.toBe(createHash("sha256").update("198.51.100.77").digest("hex"));
    expect(a.ip_hash).not.toBe(hmacHex("ip:198.51.100.77", ENV));
    const all = (await h.admin.query(`select string_agg(row_to_json(a)::text, ' ') t from site_demo_applications a`)).rows[0].t as string;
    expect(all).not.toContain("198.51.100.77");
    // No column could hold an address or a tenant.
    const cols = (await h.admin.query(`select array_agg(column_name::text order by column_name) c from information_schema.columns where table_name = 'site_demo_applications'`)).rows[0].c;
    expect(cols).toEqual(["after_told_at", "assigned_to", "branch_band", "city", "cleared_at", "clearing_told_at", "clearing_told_channel", "clinic_name", "command_key", "consent_at", "consent_channel", "contact_name", "contact_role", "created_at", "current_system", "email", "follow_up_on", "id",
      "ip_hash", "notes", "privacy_version", "source", "state", "state_changed_at", "tenant_id", "whatsapp"]);
  });

  it("checks and length-limits every field and names the first bad one (ERR_INVALID_INPUT, 22023)", async () => {
    const cases: [string, Partial<Record<number, unknown>>][] = [
      ["source", { 0: "" }], ["source", { 0: "Situs" }], ["source", { 0: null }], ["source", { 0: "s" }],
      ["name", { 1: "A" }], ["name", { 1: "x".repeat(121) }], ["name", { 1: "   " }], ["name", { 1: "Ani\nSintetis" }], ["name", { 1: null }],
      ["role", { 2: "admin" }], ["role", { 2: "Owner" }], ["role", { 2: null }],
      ["clinic", { 3: "K" }], ["clinic", { 3: "x".repeat(121) }], ["clinic", { 3: "Klinik\tSintetis" }],
      ["city", { 4: "K" }], ["city", { 4: "x".repeat(81) }], ["city", { 4: "Kota\rSintetis" }],
      ["branches", { 5: "7" }], ["branches", { 5: "2–3" }], ["branches", { 5: "" }], ["branches", { 5: null }],
      ["whatsapp", { 6: "081234567890" }], ["whatsapp", { 6: "6281234567890" }], ["whatsapp", { 6: "+6221234567" }], ["whatsapp", { 6: "+628123456" }],
      ["whatsapp", { 6: "+6281234567890123" }], ["whatsapp", { 6: "+62 812 3456 7890" }], ["whatsapp", { 6: null }],
      ["email", { 7: "bukan-email" }], ["email", { 7: "ani@klinik" }], ["email", { 7: `${"a".repeat(245)}@sintetis.test` }],
      // Only a plain address: the console renders it as a mailto: link, where these would add recipients, a CC or a subject.
      ["email", { 7: "x@y.id?cc=evil%40attacker.test&subject=hi.com" }], ["email", { 7: "evil%40attacker.test%2cx@y.id" }],
      ["email", { 7: "ani,lain@sintetis.test" }], ["email", { 7: "ani!x@sintetis.test" }], ["email", { 7: "ani@sintetis.test/x" }],
      ["email", { 7: "ani@sintetis.test#x" }], ["email", { 7: "\"ani\"@sintetis.test" }], ["email", { 7: "ani@klinik.c0m" }],
      ["email", { 7: "ani@sintetis..test" }], ["email", { 7: "ani@@sintetis.test" }], ["email", { 7: "ani\u200b@sintetis.test" }],
      ["system", { 8: "x".repeat(121) }], ["system", { 8: "Aplikasi\nlain" }],
      ["notes", { 9: "x".repeat(1001) }], ["notes", { 9: "catatan\u0007" }],
      // A C1 control character (NEL), refused whatever the database locale's [[:cntrl:]] would say.
      ["city", { 4: "Kota\u0085Sintetis" }], ["notes", { 9: "catatan\u009b" }],
      // Text that would show differently from what is stored: every invisible character, in every free-text field.
      ...INVISIBLE.map((c): [string, Partial<Record<number, unknown>>] => ["name", { 1: `Ani${c}Sintetis` }]),
      ["clinic", { 3: "Klinik\u202eSintetis" }], ["city", { 4: "\ufeffKota Sintetis" }], ["system", { 8: "Aplikasi\u200blain" }],
      ["notes", { 9: "Baris satu.\nBaris\u2066 dua." }], ["notes", { 9: "catatan\u200f" }],
      ["consent", { 10: false }], ["consent", { 10: null }],
      ["privacy_version", { 11: "2026-12" }], ["privacy_version", { 11: "v1" }], ["privacy_version", { 11: null }],
      ["ip_hash", { 12: "abc" }], ["ip_hash", { 12: "A".repeat(64) }], ["ip_hash", { 12: "g".repeat(64) }], ["ip_hash", { 12: null }],
    ];
    const before = (await h.admin.query(`select count(*)::int n from site_demo_applications`)).rows[0].n;
    for (const [field, over] of cases) {
      await expect(submitRaw(args(over)), `${field} ${JSON.stringify(over)}`).rejects.toMatchObject({ code: "22023", message: `ERR_INVALID_INPUT: ${field}` });
    }
    // The first bad field is the one named.
    await expect(submitRaw(args({ 1: "A", 6: "bad", 10: false }))).rejects.toMatchObject({ message: "ERR_INVALID_INPUT: name" });
    // The table check and the definer hold the same Email pattern, so no input reaches a constraint error; the table refuses the
    // address of the review's example even when written directly.
    const check = (await h.admin.query(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'site_demo_applications_email_check'`)).rows[0].d as string;
    const definer = (await h.admin.query(`select prosrc from pg_proc where proname = 'site_demo_application_submit'`)).rows[0].prosrc as string;
    expect(check).toContain(`'${EMAIL_RE}'`);
    expect(definer).toContain(`'${EMAIL_RE}'`);
    await expect(h.admin.query(
      `insert into site_demo_applications (source, created_at, contact_name, contact_role, clinic_name, city, branch_band, whatsapp, email, consent_at, privacy_version, ip_hash, state_changed_at)
       values ('situs', now(), 'Ani Sintetis', 'owner', 'Klinik Sintetis', 'Kota Sintetis', '1', '+6281234567890', 'x@y.id?cc=evil%40attacker.test&subject=hi.com', now(), $1, $2, now())`,
      [VERSION, hex64()])).rejects.toMatchObject({ code: "23514", constraint: "site_demo_applications_email_check" });
    expect((await h.admin.query(`select count(*)::int n from site_demo_applications`)).rows[0].n).toBe(before);
    // submitDemoApplication answers with the field; an unknown failure is thrown.
    expect(await submitDemoApplication(appDb, valid({ whatsapp: "0812" }), "198.51.100.30", VERSION, ENV)).toEqual({ ok: false, reason: "invalid", field: "whatsapp" });
    expect(await submitDemoApplication(appDb, valid({ consent: false }), "198.51.100.30", VERSION, ENV)).toEqual({ ok: false, reason: "invalid", field: "consent" });
    await expect(submitDemoApplication(appDb, valid(), "198.51.100.30", VERSION, { DEPLOY_ENV: "production" })).rejects.toThrow(/ERR_CONFIG/);
  });

  it("accepts each limit exactly: 2 and 120 characters, an 80-character city, 8 to 13 digits after +62, a 1,000-character note with line breaks", async () => {
    const ok: Partial<Record<number, unknown>>[] = [
      { 1: "Al", 3: "Kl", 4: "Ko" },
      { 1: "x".repeat(120), 3: "y".repeat(120), 4: "z".repeat(80), 8: "s".repeat(120) },
      { 6: "+6281234567" }, { 6: "+628123456789012" },
      { 7: `${"a".repeat(240)}@sintetis.test` }, // 254 characters
      { 7: "Ani.S_x+demo-1@Mail.Klinik-Sintetis.co.id" }, // dots, underscore, plus, hyphen, sub-domains; stored lower-case
      { 1: "Ani Śintetis", 3: "Klinik Kécantikan", 4: "Kota Ñ" }, // letters beyond ASCII stay accepted
      // Emoji built with the zero-width joiner, and the non-joiner: no hidden or reordered text (R3 review round 2).
      { 1: "Ani 👩‍⚕️", 3: "Klinik\u200cSintetis", 9: "Mau lihat jadwal dan kasir 💆‍♀️ ❤️‍🔥" },
      { 9: NOTE_1000 }, // 1,000 characters with line breaks and a tab
      { 2: "manajer", 5: "1" }, { 2: "dokter", 5: "4-5" }, { 2: "lainnya", 5: "6+" },
    ];
    expect(NOTE_1000).toHaveLength(1000);
    for (const over of ok) await expect(submitRaw(args(over)), JSON.stringify(over).slice(0, 80)).resolves.toBeTruthy();
    expect((await h.admin.query(`select count(*)::int n from site_demo_applications where notes = $1`, [NOTE_1000])).rows[0].n).toBe(1);
  });

  it("keeps the same application once when it is sent again within a day, also at the same moment and at the quota; one changed word is another", async () => {
    const [ip, clinic] = ["198.51.100.180", "Klinik Kirim Ulang Sintetis"];
    const n = async () => (await h.admin.query(`select count(*)::int n from site_demo_applications where clinic_name = $1`, [clinic])).rows[0].n;
    expect(await Promise.all([1, 2, 3].map(() => submitDemoApplication(appDb, valid({ clinic }), ip, VERSION, ENV)))).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(await submitDemoApplication(appDb, valid({ clinic }), "198.51.100.181", VERSION, ENV)).toEqual({ ok: true }); // the phone changed its connection
    expect(await n()).toBe(1);
    for (let i = 2; i <= 5; i++) expect(await submitDemoApplication(appDb, valid({ clinic, notes: `Catatan ${i}` }), ip, VERSION, ENV)).toEqual({ ok: true });
    expect(await n()).toBe(5);
    expect(await submitDemoApplication(appDb, valid({ clinic }), ip, VERSION, ENV)).toEqual({ ok: true }); // already here: no refusal
    expect(await submitDemoApplication(appDb, valid({ clinic, notes: "Catatan 6" }), ip, VERSION, ENV)).toEqual({ ok: false, reason: "rate_limited" });
    await h.admin.query(`update site_demo_applications set created_at = created_at - interval '25 hours', consent_at = consent_at - interval '25 hours' where clinic_name = $1`, [clinic]);
    expect(await submitDemoApplication(appDb, valid({ clinic }), ip, VERSION, ENV)).toEqual({ ok: true });
    expect(await n()).toBe(6);
  });

  it("allows 5 applications per IP hash in 24 hours; an older one no longer counts; another address is not affected", async () => {
    const ip = "198.51.100.200";
    for (let i = 0; i < 5; i++) expect(await submitDemoApplication(appDb, other(), ip, VERSION, ENV), `#${i + 1}`).toEqual({ ok: true });
    expect(await submitDemoApplication(appDb, other(), ip, VERSION, ENV)).toEqual({ ok: false, reason: "rate_limited" });
    await expect(submitRaw(args({ 12: hmacHex(`site_demo_ip:${ip}`, ENV) }))).rejects.toMatchObject({ code: "55000", message: "ERR_RATE_LIMITED: ip_quota" });
    expect(await submitDemoApplication(appDb, other(), "198.51.100.201", VERSION, ENV)).toEqual({ ok: true });
    const hash = hmacHex(`site_demo_ip:${ip}`, ENV);
    await h.admin.query(
      `update site_demo_applications set created_at = created_at - interval '25 hours', consent_at = consent_at - interval '25 hours'
        where id = (select id from site_demo_applications where ip_hash = $1 order by created_at limit 1)`, [hash]);
    expect(await submitDemoApplication(appDb, other(), ip, VERSION, ENV)).toEqual({ ok: true });
    expect((await h.admin.query(`select count(*)::int n from site_demo_applications where ip_hash = $1`, [hash])).rows[0].n).toBe(6);
  });

  it("counts an IPv6 address by its /64 (rotating through it does not reset the count; another /64 is not affected) and an IPv4-mapped one as its IPv4 address", async () => {
    // Five different addresses, in five notations, all in 2001:db8:0:1::/64.
    for (const ip of ["2001:db8:0:1::1", "2001:DB8:0:1:ffff:ffff:ffff:fffe", "2001:0db8:0000:0001:0000:0000:0000:0005", "2001:db8:0:1:1:2:3.4.5.6", "2001:db8:0:1::abcd%eth0"]) {
      expect(await submitDemoApplication(appDb, other(), ip, VERSION, ENV), ip).toEqual({ ok: true });
    }
    const key = hmacHex("site_demo_ip:2001:0db8:0000:0001::/64", ENV);
    expect((await h.admin.query(`select count(*)::int n from site_demo_applications where ip_hash = $1`, [key])).rows[0].n).toBe(5);
    expect(await submitDemoApplication(appDb, other(), "2001:db8:0:1::99", VERSION, ENV)).toEqual({ ok: false, reason: "rate_limited" });
    expect(await submitDemoApplication(appDb, other(), "2001:db8:0:2::1", VERSION, ENV)).toEqual({ ok: true });
    expect((await newest()).ip_hash).toBe(hmacHex("site_demo_ip:2001:0db8:0000:0002::/64", ENV));
    // 198.51.100.210 at its limit: the same address written as IPv4-mapped IPv6, dotted or in hex, is refused too.
    for (let i = 0; i < 5; i++) expect(await submitDemoApplication(appDb, other(), "198.51.100.210", VERSION, ENV)).toEqual({ ok: true });
    for (const ip of ["::ffff:198.51.100.210", "::FFFF:C633:64D2", "0:0:0:0:0:ffff:198.51.100.210"]) {
      expect(await submitDemoApplication(appDb, other(), ip, VERSION, ENV), ip).toEqual({ ok: false, reason: "rate_limited" });
    }
  });

  it("is refused while a tenant context is bound (no clinic request path writes or probes it), and to every role but clinic_app", async () => {
    await expect(withTenantContext(appDb, clinicOwner(), (c) => submitRaw(args(), c)))
      .rejects.toMatchObject({ code: "42501", message: "ERR_FORBIDDEN: site applications run unbound" });
    await expect(submitRaw(args(), consoleDb)).rejects.toMatchObject({ code: "42501" });
    await expect(submitRaw(args(), bare)).rejects.toMatchObject({ code: "42501" });
    const exec = (await h.admin.query(
      `select r.rolname, has_function_privilege(r.rolname, 'public.site_demo_application_submit(text,text,text,text,text,text,text,text,text,text,boolean,text,text)', 'EXECUTE') x
         from pg_roles r where r.rolname = any($1) order by 1`, [[APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE, OPERATOR_GROUP_ROLE, EXECUTOR_GROUP_ROLE]])).rows;
    expect(Object.fromEntries(exec.map((r) => [r.rolname, r.x]))).toEqual({
      [APP_GROUP_ROLE]: true, [AUTH_GROUP_ROLE]: false, [VENDOR_GROUP_ROLE]: false, [OPERATOR_GROUP_ROLE]: false, [EXECUTOR_GROUP_ROLE]: false,
    });
  });
});

describe("the endpoint keeps the privacy policy version the page showed (POST /api/v1/site/ajukan-demo)", () => {
  const SITE = "site.test.local";
  const KEYS = ["DEPLOY_ENV", "SITE_HOST", "TRUSTED_IP_HEADER"] as const;
  const saved: Partial<Record<(typeof KEYS)[number], string>> = {};
  beforeEach(() => {
    for (const k of KEYS) saved[k] = process.env[k];
    Object.assign(process.env, { DEPLOY_ENV: "local", SITE_HOST: SITE, TRUSTED_IP_HEADER: "x-real-ip" });
    // Nothing leaves the process: Turnstile takes the unconfigured path (no secret, outside production) and fetch would throw.
    vi.stubGlobal("fetch", () => { throw new Error("network touched"); });
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    vi.unstubAllGlobals();
  });
  const send = (fields: Record<string, string>, json = true, ip = "2001:db8:0:9::1") => {
    const body = new URLSearchParams(fields).toString();
    return POST(new NextRequest(`http://${SITE}/api/v1/site/ajukan-demo`, {
      method: "POST",
      headers: {
        host: SITE, origin: `http://${SITE}`, "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)),
        "x-real-ip": ip, ...(json ? { accept: "application/json" } : {}),
      },
      body,
    }));
  };
  const fields = { nama: "Budi Sintetis", peran: "manajer", klinik: "Klinik Versi Sintetis", kota: "Kota Sintetis", cabang: "1", whatsapp: "0812 3456 7002", setuju: "ya" };

  it("refuses a missing or another version with galat=versi (409, or a 303 back to the form) and stores nothing; the page's version is stored", async () => {
    expect(process.env.TURNSTILE_SECRET_KEY).toBeUndefined();
    const count = async () => (await h.admin.query(`select count(*)::int n from site_demo_applications`)).rows[0].n as number;
    const before = await count();
    for (const versi of [undefined, "", "2026-01-01", `${SITE_PRIVACY_VERSION} `]) {
      const res = await send(versi === undefined ? fields : { ...fields, versi });
      expect(res.status, String(versi)).toBe(409);
      expect(await res.json()).toEqual({ ok: false, galat: "versi" });
    }
    const plain = await send({ ...fields, versi: "2026-01-01" }, false);
    expect(plain.status).toBe(303);
    expect(plain.headers.get("location")).toBe("/ajukan-demo?galat=versi");
    expect(await count()).toBe(before);
    const ok = await send({ ...fields, versi: SITE_PRIVACY_VERSION });
    expect(await ok.json()).toEqual({ ok: true });
    expect(await count()).toBe(before + 1);
    expect(await newest()).toMatchObject({
      clinic_name: "Klinik Versi Sintetis", privacy_version: SITE_PRIVACY_VERSION, ip_hash: hmacHex("site_demo_ip:2001:0db8:0000:0009::/64", process.env),
    });
  });

  it("records a corrected number as a new application with a note naming the old last four digits, ignores invalid/same nomor_lama, and skips the line past 1,000 chars", async () => {
    const count = async () => (await h.admin.query(`select count(*)::int n from site_demo_applications`)).rows[0].n as number;
    const base = { ...fields, klinik: "Klinik Perbaikan Sintetis", versi: SITE_PRIVACY_VERSION };
    const ipA = "2001:db8:0:a::1";
    const ipB = "2001:db8:0:b::1";
    const c0 = await count();

    expect(await (await send({ ...base, whatsapp: "0812 3456 7002", catatan: "Mau lihat kasir." }, true, ipA)).json()).toEqual({ ok: true });
    expect(await count()).toBe(c0 + 1);

    // Correction with a different valid nomor_lama: stores a second row with the prefixed line.
    const fix = { ...base, whatsapp: "0812 3456 7999", nomor_lama: "+6281234567002", catatan: "Mau lihat kasir." };
    expect(await (await send(fix, true, ipA)).json()).toEqual({ ok: true });
    expect(await count()).toBe(c0 + 2);
    expect(await newest()).toMatchObject({
      whatsapp: "+6281234567999",
      notes: "Perbaikan nomor: pengajuan sebelumnya memakai nomor berakhiran 7002. Pakai nomor di pengajuan ini.\nMau lihat kasir.",
    });

    // Same correction sent again: deduplicated, nothing more stored.
    expect(await (await send(fix, true, ipA)).json()).toEqual({ ok: true });
    expect(await count()).toBe(c0 + 2);

    // nomor_lama equal to the sent number: notes kept as typed.
    expect(await (await send({ ...base, whatsapp: "0812 3456 7999", nomor_lama: "+6281234567999", catatan: "Catatan nomor sama." }, true, ipA)).json()).toEqual({ ok: true });
    expect(await count()).toBe(c0 + 3);
    expect(await newest()).toMatchObject({ whatsapp: "+6281234567999", notes: "Catatan nomor sama." });

    // Non-number nomor_lama ("<script>"): ignored without refusal, notes kept as typed.
    expect(await (await send({ ...base, whatsapp: "0812 3456 7999", nomor_lama: "<script>", catatan: "Catatan bukan nomor." }, true, ipA)).json()).toEqual({ ok: true });
    expect(await count()).toBe(c0 + 4);
    expect(await newest()).toMatchObject({ whatsapp: "+6281234567999", notes: "Catatan bukan nomor." });

    // 1,000-character typed notes: stored without the line so it never exceeds the limit.
    const longNotes = "a".repeat(1000);
    expect(await (await send({ ...base, whatsapp: "0812 3456 7888", nomor_lama: "+6281234567002", catatan: longNotes }, true, ipB)).json()).toEqual({ ok: true });
    expect(await count()).toBe(c0 + 5);
    expect(await newest()).toMatchObject({ whatsapp: "+6281234567888", notes: longNotes });
  });
});

describe("no read outside the console entry points (TEN-16, TEN-17)", () => {
  it("no runtime role has any privilege on either table; the app (anonymous or tenant-bound), the console role and PUBLIC are refused", async () => {
    const priv = (await h.admin.query(
      `select r.rolname, t.t, has_table_privilege(r.rolname, t.t, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              or has_any_column_privilege(r.rolname, t.t, 'SELECT,INSERT,UPDATE,REFERENCES') p
         from pg_roles r, unnest(array['public.site_demo_applications', 'public.site_demo_application_events']) t(t)
        where r.rolname = any($1)`, [[APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE, OPERATOR_GROUP_ROLE, EXECUTOR_GROUP_ROLE]])).rows;
    expect(priv.filter((r) => r.p)).toEqual([]);
    for (const db of [appDb, consoleDb, bare]) {
      for (const t of ["site_demo_applications", "site_demo_application_events"]) {
        await expect(db.query(`select 1 from ${t} limit 1`), t).rejects.toMatchObject({ code: "42501" });
      }
      await expect(db.query(`insert into site_demo_applications (source) values ('situs')`)).rejects.toMatchObject({ code: "42501" });
    }
    // Cross-tenant negative: a clinic owner's request (tenant A bound, every branch) reads neither table and reaches no console reader.
    for (const q of [`select 1 from site_demo_applications limit 1`, `select 1 from site_demo_application_events limit 1`,
      `select vendor_console_demo_applications('a', 'b', null)`]) {
      await expect(withTenantContext(appDb, clinicOwner(), (c) => c.query(q)), q).rejects.toMatchObject({ code: "42501" });
    }
    for (const q of [`select vendor_console_demo_applications('a', 'b', null)`, `select vendor_console_demo_application('a', 'b', null)`,
      `select vendor_console_demo_application_set('a', 'b', null, 'baru', 'baru', 'x')`]) {
      await expect(appDb.query(q), q).rejects.toMatchObject({ code: "42501" });
      await expect(bare.query(q), q).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("without a vendor session nothing is read, written or logged", async () => {
    const n0 = await actions();
    const first = (await h.admin.query(`select id from site_demo_applications limit 1`)).rows[0].id as string;
    expect(await demoApplications(consoleDb, as("no-such-token"), null)).toMatchObject({ ok: false, code: "ERR_FORBIDDEN", reason: "no_session" });
    expect(await demoApplication(consoleDb, as("no-such-token"), first)).toMatchObject({ ok: false, reason: "no_session" });
    expect(await setDemoApplication(consoleDb, as("no-such-token"), first, "ditolak", "baru", "")).toMatchObject({ ok: false, reason: "no_session" });
    expect(await actions()).toBe(n0);
    expect((await row(first)).state).toBe("baru");
  });
});

describe("Konsol Vendor › Pengajuan Demo readers", () => {
  it("platform owner and onboarding read the list (newest first, per-state counts, a state filter) and each read is logged", async () => {
    for (const [tok, role] of [[poTok, "platform_owner"], [onbTok, "onboarding"]] as const) {
      const r = await demoApplications(consoleDb, as(tok), null);
      expect(r.ok, role).toBe(true);
      if (!r.ok) continue;
      const total = (await h.admin.query(`select count(*)::int n from site_demo_applications`)).rows[0].n;
      expect(Object.values(r.data.counts).reduce((x, y) => x + y, 0)).toBe(total);
      expect(r.data.counts).toMatchObject({ baru: total, dihubungi: 0, demo: 0, penawaran: 0, ditolak: 0, jadi_tenant: 0 });
      expect(r.data.rows.length).toBe(Math.min(total, 200));
      const times = r.data.rows.map((x) => new Date(x.created_at).getTime());
      expect([...times].sort((x, y) => y - x)).toEqual(times);
      expect(Object.keys(r.data.rows[0]).sort()).toEqual(["assigned_to", "branch_band", "city", "cleared_at", "clinic_name", "contact_name", "contact_role", "created_at", "follow_up_on", "id", "state", "state_changed_at", "tell_after", "tenant_id", "told_at"]);
      expect(await lastAction(), role).toMatchObject({ action: "demo_applications_read", outcome: "success", reason_code: "list", acting_role: role });
    }
    const baru = await demoApplications(consoleDb, as(poTok), "baru");
    expect(baru.ok && baru.data.rows.every((x) => x.state === "baru")).toBe(true);
    const none = await demoApplications(consoleDb, as(poTok), "jadi_tenant");
    expect(none.ok && none.data.rows).toEqual([]);
    expect(await demoApplications(consoleDb, as(poTok), "selesai" as never)).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await lastAction()).toMatchObject({ action: "demo_applications_read", outcome: "denied", reason_code: "invalid_input" });
  });

  it("the detail returns every stored field but the IP hash, and an unknown id is not found; both logged with the object", async () => {
    const a = await newest();
    const r = await demoApplication(consoleDb, as(onbTok), a.id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.application).toMatchObject({ id: a.id, source: "situs", whatsapp: a.whatsapp, privacy_version: VERSION, state: "baru" });
    expect(new Date(r.data.application.consent_at).getTime()).toBe(new Date(a.consent_at).getTime());
    expect(r.data.events).toEqual([]);
    expect(JSON.stringify(r.data)).not.toContain(a.ip_hash);
    expect(JSON.stringify(r.data)).not.toContain("ip_hash");
    expect(await lastAction()).toMatchObject({ action: "demo_application_read", outcome: "success", reason_code: "read", object_id: a.id });
    const ghost = randomUUID();
    expect(await demoApplication(consoleDb, as(poTok), ghost)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await lastAction()).toMatchObject({ action: "demo_application_read", outcome: "denied", reason_code: "not_found", object_id: ghost });
  });

  it("support, vendor finance and the vendor auditor are refused every entry point, each refusal logged, nothing changed", async () => {
    const a = await newest();
    for (const [tok, role] of [[supTok, "support"], [finTok, "vendor_finance"], [audTok, "vendor_auditor"]] as const) {
      expect(await demoApplications(consoleDb, as(tok), null), role).toMatchObject({ ok: false, code: "ERR_FORBIDDEN", reason: "role_not_held" });
      expect(await lastAction(), role).toMatchObject({ action: "demo_applications_read", outcome: "denied", reason_code: "role_not_held" });
      expect(await demoApplication(consoleDb, as(tok), a.id), role).toMatchObject({ ok: false, reason: "role_not_held" });
      expect(await lastAction(), role).toMatchObject({ action: "demo_application_read", outcome: "denied", reason_code: "role_not_held" });
      expect(await setDemoApplication(consoleDb, as(tok), a.id, "ditolak", "baru", "Tidak cocok"), role).toMatchObject({ ok: false, reason: "role_not_held" });
      expect(await lastAction(), role).toMatchObject({ action: "demo_application_update", outcome: "denied", reason_code: "role_not_held" });
    }
    expect((await row(a.id)).state).toBe("baru");
  });
});

describe("Ubah Status (vendor_console_demo_application_set)", () => {
  it("a state change with a note: the row, one history row with the staff member, one success log line naming the new state", async () => {
    const a = await newest();
    expect(await setDemoApplication(consoleDb, as(poTok), a.id, "dihubungi", "baru", "  Sudah dihubungi lewat WhatsApp.  ")).toEqual({ ok: true, data: { ok: true, state: "dihubungi" } });
    const after = await row(a.id);
    expect(after.state).toBe("dihubungi");
    expect(new Date(after.state_changed_at).getTime()).toBeGreaterThan(new Date(a.state_changed_at).getTime());
    const ev = (await h.admin.query(`select staff_id, from_state, to_state, note from site_demo_application_events where application_id = $1`, [a.id])).rows;
    expect(ev).toEqual([{ staff_id: poStaff, from_state: "baru", to_state: "dihubungi", note: "Sudah dihubungi lewat WhatsApp." }]);
    expect(await lastAction()).toMatchObject({ action: "demo_application_update", outcome: "success", reason_code: "state_dihubungi", object_id: a.id, acting_role: "platform_owner" });
    // A change without a note is fine; the detail lists the history newest first with the staff member's name.
    expect(await setDemoApplication(consoleDb, as(onbTok), a.id, "demo", "dihubungi", "")).toMatchObject({ ok: true });
    const d = await demoApplication(consoleDb, as(onbTok), a.id);
    expect(d.ok && d.data.events.map(({ staff, from, to, note }) => ({ staff, from, to, note }))).toEqual([
      { staff: "Oki Onboarding", from: "dihubungi", to: "demo", note: null },
      { staff: "Rani Pemilik Platform", from: "baru", to: "dihubungi", note: "Sudah dihubungi lewat WhatsApp." },
    ]);
  });

  it("a note on the current state is a history row of its own; the same state without a note is refused", async () => {
    const a = await newest(); // state demo from the case above
    const stamp = (await row(a.id)).state_changed_at;
    expect(await setDemoApplication(consoleDb, as(onbTok), a.id, "demo", "demo", "Demo dijadwalkan ulang oleh klinik.\nMenunggu konfirmasi.")).toMatchObject({ ok: true });
    expect(await lastAction()).toMatchObject({ action: "demo_application_update", outcome: "success", reason_code: "note" });
    expect((await row(a.id)).state_changed_at).toEqual(stamp);
    expect(await setDemoApplication(consoleDb, as(onbTok), a.id, "demo", "demo", "   ")).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await lastAction()).toMatchObject({ action: "demo_application_update", outcome: "denied", reason_code: "invalid_input", object_id: a.id });
    expect((await h.admin.query(`select count(*)::int n from site_demo_application_events where application_id = $1`, [a.id])).rows[0].n).toBe(3);
  });

  it("refusals are logged and change nothing: a stale view, an unknown state, a long, control- or invisible-character note, an unknown id, a stale step-up", async () => {
    const a = await newest(); // state demo
    const events = async () => (await h.admin.query(`select count(*)::int n from site_demo_application_events where application_id = $1`, [a.id])).rows[0].n;
    const e0 = await events();
    expect(await setDemoApplication(consoleDb, as(poTok), a.id, "ditolak", "baru", "")).toMatchObject({ ok: false, code: "ERR_VERSION_CONFLICT", reason: "stale_state" });
    expect(await lastAction()).toMatchObject({ action: "demo_application_update", outcome: "denied", reason_code: "stale_state", object_id: a.id });
    for (const [to, expected, note] of [["selesai", "demo", ""], ["ditolak", "selesai", ""], ["ditolak", "demo", "x".repeat(1001)], ["ditolak", "demo", "catatan\u0007"],
      ["ditolak", "demo", "Klinik memilih\u202e sistem lain."], ["ditolak", "demo", "\ufeffTidak jadi."]]) {
      expect(await setDemoApplication(consoleDb, as(poTok), a.id, to, expected, note), `${to} ${expected}`).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
      expect(await lastAction()).toMatchObject({ outcome: "denied", reason_code: "invalid_input" });
    }
    const ghost = randomUUID();
    expect(await setDemoApplication(consoleDb, as(poTok), ghost, "ditolak", "baru", "")).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await lastAction()).toMatchObject({ outcome: "denied", reason_code: "not_found", object_id: ghost });
    expect(await setDemoApplication(consoleDb, as(poTok), null, "ditolak", "baru", "")).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    // The readers take a 12-hour-old second factor; a change needs one from the last 10 minutes.
    const stale = await session(PO, "11 minutes");
    expect((await demoApplication(consoleDb, as(stale), a.id)).ok).toBe(true);
    expect(await setDemoApplication(consoleDb, as(stale), a.id, "ditolak", "demo", "")).toMatchObject({ ok: false, reason: "totp_not_verified" });
    expect(await lastAction()).toMatchObject({ action: "demo_application_update", outcome: "denied", reason_code: "totp_not_verified" });
    expect((await row(a.id)).state).toBe("demo");
    expect(await events()).toBe(e0);
  });

  it("two editors on the same view: exactly one change applies, the other is refused as stale", async () => {
    const a = await newest(); // state demo
    const both = await Promise.all([
      setDemoApplication(consoleDb, as(poTok), a.id, "penawaran", "demo", "Penawaran dikirim."),
      setDemoApplication(consoleDb, as(onbTok), a.id, "ditolak", "demo", "Klinik memilih sistem lain."),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.filter((r) => !r.ok && r.reason === "stale_state")).toHaveLength(1);
    const st = (await row(a.id)).state;
    expect(["penawaran", "ditolak"]).toContain(st);
    expect(await setDemoApplication(consoleDb, as(poTok), a.id, "jadi_tenant", st, "")).toMatchObject({ ok: true, data: { state: "jadi_tenant" } });
    const list = await demoApplications(consoleDb, as(poTok), "jadi_tenant");
    expect(list.ok && list.data.rows.map((x) => x.id)).toEqual([a.id]);
  });
});

describe("clearing on request (0228, ACCESS-14)", () => {
  it("platform owner and onboarding clear the person; state, dates and consent stay; every outcome logged", async () => {
    expect(await submitDemoApplication(appDb, valid({ name: "Citra Dihapus", clinic: "Klinik Dihapus Sintetis" }), "198.51.100.77", VERSION, ENV)).toEqual({ ok: true });
    const a = await newest();
    expect((await setDemoApplication(consoleDb, as(poTok), a.id, "dihubungi", "baru", "Citra minta ditelepon")).ok).toBe(true);
    for (const t of [supTok, finTok, audTok]) expect(await clearDemoApplication(consoleDb, as(t), a.id, "dihubungi")).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    expect(await clearDemoApplication(consoleDb, as(await session(ONB, "11 minutes")), a.id, "dihubungi")).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" }); // step-up
    expect(await clearDemoApplication(consoleDb, as(onbTok), a.id, "baru")).toMatchObject({ ok: false, reason: "stale_state" });
    expect(await clearDemoApplication(consoleDb, as(onbTok), randomUUID(), "baru")).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await row(a.id)).toMatchObject({ contact_name: "Citra Dihapus", cleared_at: null });
    expect(await clearDemoApplication(consoleDb, as(onbTok), a.id, "dihubungi")).toMatchObject({ ok: true });
    const first = await row(a.id);
    expect(first).toMatchObject({ contact_name: "Data dihapus", clinic_name: "Data dihapus", city: "Data dihapus", whatsapp: CLEARED_WHATSAPP, email: null, current_system: null, notes: null, state: "dihubungi", branch_band: a.branch_band });
    expect([first.created_at, first.consent_at, first.privacy_version]).toEqual([a.created_at, a.consent_at, a.privacy_version]);
    expect(first.ip_hash).toBe("0".repeat(64));
    expect(await clearDemoApplication(consoleDb, as(onbTok), a.id, "dihubungi")).toMatchObject({ ok: true }); // double click
    expect((await row(a.id)).cleared_at).toEqual(first.cleared_at);
    expect((await h.admin.query(`select note from site_demo_application_events where application_id = $1 and note is not null`, [a.id])).rows).toEqual([{ note: "Data dihapus" }]);
    expect(await lastAction()).toMatchObject({ action: "demo_application_clear", outcome: "success", reason_code: "cleared", object_id: a.id });
    const d = await demoApplication(consoleDb, as(poTok), a.id);
    expect(d.ok && JSON.stringify(d.data)).not.toMatch(/Citra|Klinik Dihapus/);
    await expect(appDb.query(`select vendor_console_demo_application_clear('x', '203.0.113.10', $1, 'baru')`, [a.id])).rejects.toMatchObject({ code: "42501" });
  });
  it("an application that became a customer is not cleared here", async () => {
    expect(await submitDemoApplication(appDb, valid({ clinic: "Klinik Jadi Sintetis" }), "198.51.100.78", VERSION, ENV)).toEqual({ ok: true });
    const a = await newest();
    expect((await setDemoApplication(consoleDb, as(poTok), a.id, "jadi_tenant", "baru", "")).ok).toBe(true);
    expect(await clearDemoApplication(consoleDb, as(poTok), a.id, "jadi_tenant")).toMatchObject({ ok: false, reason: "became_tenant" });
    expect((await row(a.id)).clinic_name).toBe("Klinik Jadi Sintetis");
  });
  it("by time (0264, 0334): 12 months, only after a recorded notice of 3x24 hours, no customer; the number stays until the person hears that the data is gone", async () => {
    const make = async (clinic: string, months: number) => {
      expect(await submitDemoApplication(appDb, valid({ clinic }), `198.51.100.${90 + months}`, VERSION, ENV)).toEqual({ ok: true });
      const a = await newest();
      await h.admin.query(`update site_demo_applications set created_at = created_at - make_interval(months => $2), consent_at = consent_at - make_interval(months => $2), state_changed_at = state_changed_at - make_interval(months => $2) where id = $1`, [a.id, months]);
      return a.id as string;
    };
    const tell = (id: string, phase: string, channel = "whatsapp", tok = poTok, state = "baru") => tellDemoApplication(consoleDb, as(tok), id, phase, channel, state);
    const back = (id: string, hours: number) => h.admin.query(`update site_demo_applications set clearing_told_at = clearing_told_at - make_interval(hours => $2) where id = $1`, [id, hours]);
    expect((await h.admin.query(`select months, starts_on::text as on from data_clearing_rules where kind = 'demo_application'`)).rows).toEqual([{ months: 12, on: "2026-12-24" }]); // how it ships (0334)
    await h.admin.query(`insert into data_clearing_rules (kind, months, starts_on, note) values ('demo_application', 12, (now() - interval '20 months')::date, 'Uji sintetis: berlaku saat ketiganya dikirim')`);
    const [old, young, customer, gone] = [await make("Klinik Lama Sintetis", 13), await make("Klinik Baru Sintetis", 11), await make("Klinik Pelanggan Sintetis", 14), await make("Klinik Hilang Sintetis", 15)];
    await h.admin.query(`update site_demo_applications set state = 'jadi_tenant' where id = $1`, [customer]);
    expect(await clearDueDemoApplications(appDb)).toBe(0); // nobody was told
    expect((await row(old)).clinic_name).toBe("Klinik Lama Sintetis");

    for (const t of [supTok, finTok, audTok]) expect(await tell(old, "before", "whatsapp", t)).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    expect(await tell(old, "before", "burung")).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await tell(old, "before", "whatsapp", poTok, "demo")).toMatchObject({ ok: false, reason: "stale_state" });
    expect(await tell(old, "after")).toMatchObject({ ok: false, reason: "not_cleared" });
    expect(await tell(young, "before")).toMatchObject({ ok: false, reason: "not_due" });
    expect(await tell(customer, "before", "whatsapp", poTok, "jadi_tenant")).toMatchObject({ ok: false, reason: "became_tenant" });
    expect(await tell(old, "before")).toMatchObject({ ok: true });
    const at = (await row(old)).clearing_told_at;
    expect(await tell(old, "before", "whatsapp", onbTok)).toMatchObject({ ok: true }); // double click: the first time stays
    expect((await row(old)).clearing_told_at).toEqual(at);
    expect(await lastAction()).toMatchObject({ action: "demo_application_told", outcome: "success", object_id: old });
    expect(await clearDueDemoApplications(appDb)).toBe(0); // 3x24 hours have not passed
    expect(await tell(old, "before", "unreachable")).toMatchObject({ ok: false, reason: "told_recently" }); // no way around the 3x24 hours
    expect(await clearDueDemoApplications(appDb)).toBe(0);
    await back(old, 73);
    expect(await tell(gone, "before", "unreachable")).toMatchObject({ ok: true });
    expect((await Promise.all([clearDueDemoApplications(appDb), clearDueDemoApplications(appDb)])).reduce((a, b) => a + b)).toBe(2); // two workers at once: each application once
    expect(await row(old)).toMatchObject({ clinic_name: "Data dihapus", contact_name: "Data dihapus", email: null, state: "baru", whatsapp: "+6281234567890" }); // the number stays until the person is told
    expect(await row(gone)).toMatchObject({ clinic_name: "Data dihapus", whatsapp: CLEARED_WHATSAPP });
    expect([(await row(young)).clinic_name, (await row(customer)).clinic_name]).toEqual(["Klinik Baru Sintetis", "Klinik Pelanggan Sintetis"]);
    expect(await lastAction()).toMatchObject({ action: "demo_application_clear", outcome: "success", reason_code: "expired" });
    const list = await demoApplications(consoleDb, as(poTok), null);
    expect(list.ok && list.data.rows.filter((x) => x.tell_after).map((x) => x.id)).toEqual([old]);
    expect(await tell(old, "after")).toMatchObject({ ok: true });
    expect((await row(old)).whatsapp).toBe(CLEARED_WHATSAPP);
    expect(await tell(old, "before")).toMatchObject({ ok: false, reason: "already_cleared" });
    // never told afterwards: the number goes by itself after 14 days
    const late = await make("Klinik Lupa Sintetis", 16);
    await tell(late, "before"); await back(late, 73);
    expect(await clearDueDemoApplications(appDb)).toBe(1);
    await h.admin.query(`update site_demo_applications set cleared_at = cleared_at - interval '15 days' where id = $1`, [late]);
    expect(await clearDueDemoApplications(appDb)).toBe(0);
    expect((await row(late)).whatsapp).toBe(CLEARED_WHATSAPP);
    await expect(consoleDb.query(`select demo_application_clear_due()`)).rejects.toMatchObject({ code: "42501" });
  });
  it("is past its keeping period 12 months after the last change", () => {
    expect([pastKeep("2026-01-10T00:00:00Z", new Date("2027-01-09T23:59:00Z")), pastKeep("2026-01-10T00:00:00Z", new Date("2027-01-10T00:00:00Z"))]).toEqual([false, true]);
  });
});

// Last: it fills the hour for everyone.
describe("the site-wide quota", () => {
  it("at most 100 applications an hour from everyone; older ones no longer count", async () => {
    const recent = (await h.admin.query(`select count(*)::int n from site_demo_applications where created_at > now() - interval '1 hour'`)).rows[0].n as number;
    expect(recent).toBeLessThan(100);
    await h.admin.query(
      `insert into site_demo_applications (source, created_at, contact_name, contact_role, clinic_name, city, branch_band, whatsapp, consent_at, privacy_version, ip_hash, state_changed_at)
       select 'situs', now() - interval '10 minutes', 'Pengaju ' || g, 'owner', 'Klinik Sintetis ' || g, 'Kota Sintetis', '1', '+6281234567890', now() - interval '10 minutes', $2,
              encode(sha256(convert_to('fill' || g, 'UTF8')), 'hex'), now() - interval '10 minutes'
         from generate_series(1, $1::int) g`, [100 - recent, VERSION]);
    expect(await submitDemoApplication(appDb, other(), "198.51.100.150", VERSION, ENV)).toEqual({ ok: false, reason: "rate_limited" });
    await expect(submitRaw(args())).rejects.toMatchObject({ code: "55000", message: "ERR_RATE_LIMITED: site_quota" });
    await h.admin.query(`update site_demo_applications set created_at = created_at - interval '2 hours' where contact_name like 'Pengaju %'`);
    expect(await submitDemoApplication(appDb, other(), "198.51.100.150", VERSION, ENV)).toEqual({ ok: true });
  });
});
