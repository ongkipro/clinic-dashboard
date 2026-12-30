// TEN-17, the console itself: what a page, a write or a download of the console answers about a clinic without a running support session. The database side
// is proven in tests/rls and support.test.ts; here the real pages, the real route and the real gate run on a real database, as every role of the team.
// Two clinics carry one row in every clinic table, and every text of that row names its table and column ("RHS:patients.full_name"), so whatever an answer
// shows of a clinic names itself. One clinic never had a session; the other had one for every kind the session page can show, approved by its Owner, and it ended.
// The answers may name only what SHOWN lists. A new page or action has to be driven here too: the lists are compared with the source.
// Replaced: the cookie check of Better Auth (its gate is tested in tests/auth) and Next's request scope. Synthetic data only.
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { prerender } from "react-dom/static";
import type { ReactNode } from "react";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, OPERATOR_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { bootstrapVendor, createVendorStaff, type VendorRole } from "../../src/modules/vendor/staff/staff";
import { decideScope } from "../../src/modules/vendor/support/scope";
import { viewable } from "../../src/modules/vendor/support/view";
import { createHarness, type Harness, testPool } from "../rls/harness";

const who = vi.hoisted(() => ({ token: "", sessionId: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), connection: async () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "203.0.113.10" }), cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), usePathname: () => "/vendor", useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/auth/server", async (orig) => ({
  ...(await orig<object>()),
  createAuth: () => ({ checkSession: async () => (who.token ? { gate: "ok", token: who.token, sessionId: who.sessionId } : { gate: "anonymous" }), endOwnSession: async () => false, ownSecurity: async () => null, ownSessions: async () => [] }),
}));

const ROOT = join(import.meta.dirname, "../../src/app/vendor");
const IP = "203.0.113.10", ORIGIN = "https://vendor.test.local";
const ROLES: VendorRole[] = ["platform_owner", "onboarding", "support", "vendor_finance", "vendor_auditor"];
type Clinic = { tenant: string; row: string; session: string | null };
let h: Harness;
let none: Clinic; let ended: Clinic;
const tokens = new Map<string, { token: string; id: string }>();
const filled: string[] = [], unfilled: string[] = [];

// One row in every clinic table. All its ids are one id, so every join of a reader finds its partner; triggers, keys and value checks are off for this only.
// Left out: what the vendor's own work writes about a clinic (support, invitations, lifecycle, bills), which the steps below make for real.
const OWN = /^(support_|vendor_|tenant_|server_fee|platform_|operator_)/;
const REAL: Record<string, string> = { "onboarding_checklist_items.status": "open", "onboarding_checklist_items.item": "catalog", "site_demo_applications.state": "baru" }; // a page picks its words by these
async function fill(tenant: string, row: string) {
  const cols = (await h.admin.query(`
    select c.table_name::text t, c.column_name::text n, c.udt_name::text u, c.character_maximum_length m,
           (select string_agg(pg_get_constraintdef(k.oid), ' ') from pg_constraint k where k.contype = 'c' and k.conrelid = format('public.%I', c.table_name)::regclass
               and k.conkey = array[(select a.attnum from pg_attribute a where a.attrelid = k.conrelid and a.attname = c.column_name)]) as checks
      from information_schema.columns c join information_schema.tables b using (table_schema, table_name)
     where c.table_schema = 'public' and b.table_type = 'BASE TABLE' and c.is_generated = 'NEVER' and c.is_identity = 'NO'
       and exists (select 1 from information_schema.columns x where x.table_schema = 'public' and x.table_name = c.table_name and x.column_name = 'tenant_id')
     order by c.table_name, c.ordinal_position`)).rows as { t: string; n: string; u: string; checks: string | null }[];
  const tables = Map.groupBy(cols.filter((c) => !OWN.test(c.t)), (c) => c.t);
  for (const [t, list] of tables) {
    const args: unknown[] = [];
    const value = (c: (typeof list)[number]) => {
      const mark = `RHS:${t}.${c.n}`;
      const arg = (v: unknown, type: string) => `$${args.push(v)}::${type}`;
      if (c.n === "tenant_id") return arg(tenant, "uuid");
      if (c.u === "uuid") return arg(row, "uuid");
      if (c.u === "_uuid") return `array[${arg(row, "uuid")}]`;
      const fixed = REAL[`${t}.${c.n}`] ?? /ANY \(\(?ARRAY\['([^']+)'/.exec(c.checks ?? "")?.[1];
      if (c.u === "text" || c.u === "varchar") return arg(fixed ?? mark, "text");
      if (c.u === "_text") return `array[${arg(fixed ?? mark, "text")}]`;
      if (c.u === "jsonb") return arg(JSON.stringify({ isi: mark }), "jsonb");
      if (c.u === "bytea") return arg(Buffer.from(mark), "bytea");
      if (/^(int|numeric|float)/.test(c.u)) return "1";
      if (c.u === "bool") return "true";
      if (c.u === "date") return "current_date";
      if (c.u.startsWith("timestamp")) return "now()";
      if (c.u === "time") return "'09:00'";
      if (c.u === "interval") return "'1 hour'";
      if (c.u === "tstzrange") return "tstzrange(now(), now() + interval '1 hour')";
      return "default";
    };
    const sql = `insert into public."${t}" (${list.map((c) => `"${c.n}"`).join(", ")}) overriding system value values (${list.map(value).join(", ")}) on conflict do nothing`;
    try {
      await h.admin.query(sql, args);
      filled.push(t);
    } catch (e) {
      unfilled.push(`${t}: ${(e as Error).message}`);
    }
  }
}

async function clinic(name: string, state: string): Promise<Clinic> {
  const tenant = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenant, name]);
  const row = randomUUID();
  await h.admin.query(`set session_replication_role = replica`);
  await fill(tenant, row);
  await h.admin.query(`set session_replication_role = origin`);
  return { tenant, row, session: null };
}

beforeAll(async () => {
  h = await createHarness();
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  vi.stubGlobal("fetch", async () => { throw new Error("no call leaves this test"); });
  const auth = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])), vendor = h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), operator = h.urlAs(await h.createLoginRole("", [OPERATOR_GROUP_ROLE]));
  for (const [k, v] of Object.entries({ VENDOR_URL: ORIGIN, APP_URL: "https://app.test.local", AUTH_DATABASE_URL: auth, VENDOR_DATABASE_URL: vendor, OPERATOR_DATABASE_URL: operator, BETTER_AUTH_SECRET: randomBytes(32).toString("hex"), DEPLOY_ENV: "local" })) vi.stubEnv(k, v);
  const account = async (n: number) => (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, true) returning id`, [`konsol${n}@vendor-sintetis.test`])).rows[0].id as string;
  const accounts: string[] = [];
  for (const i of ROLES.keys()) accounts.push(await account(i));
  await bootstrapVendor(h.admin as pg.ClientBase, accounts[0], "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
  for (const [i, role] of ROLES.entries()) {
    if (i > 0) await createVendorStaff(h.admin as pg.ClientBase, { accountId: accounts[0], ip: IP, mfaAt: new Date() }, accounts[i], `Staf ${role}`, [role]);
    const token = randomBytes(24).toString("hex");
    const id = (await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now()) returning id`, [accounts[i], token])).rows[0].id as string;
    tokens.set(role, { token, id });
  }
  for (const { t, c } of (await h.admin.query(`select conrelid::regclass::text t, conname::text c from pg_constraint k join pg_class r on r.oid = k.conrelid where k.contype = 'c' and r.relnamespace = 'public'::regnamespace and r.relkind = 'r'
      and exists (select 1 from pg_attribute a where a.attrelid = r.oid and a.attname = 'tenant_id' and not a.attisdropped)`)).rows) if (!OWN.test(t)) await h.admin.query(`alter table ${t} drop constraint "${c}"`);
  const always = (await h.admin.query(`select tgrelid::regclass::text t, tgname::text g from pg_trigger where tgenabled = 'A' and not tgisinternal`)).rows as { t: string; g: string }[];
  for (const { t, g } of always) if (!OWN.test(t)) await h.admin.query(`alter table ${t} disable trigger "${g}"`);
  none = await clinic("PT Tanpa Sesi", "live");
  ended = await clinic("PT Sesi Berakhir", "live");
  for (const { t, g } of always) if (!OWN.test(t)) await h.admin.query(`alter table ${t} enable always trigger "${g}"`);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setKekRingForTests(undefined);
  await h?.close();
});

const as = (role: string) => { const s = tokens.get(role)!; who.token = s.token; who.sessionId = s.id; };
const marks = (text: string) => [...new Set([...text.matchAll(/RHS:([a-z0-9_]+\.[a-z0-9_]+)/g)].map((m) => m[1]))].sort();
async function html(node: ReactNode): Promise<string> {
  const errors: unknown[] = [];
  const { prelude } = await prerender(node, { onError: (e) => void errors.push(e) });
  const text = await new Response(prelude).text();
  if (errors.length) throw errors[0];
  return text;
}
// "ok" with the page's text, or what Next would do instead of a page.
async function open(path: string, id: string, query: Record<string, string>): Promise<{ how: string; text: string }> {
  const { default: Page } = (await import(join(ROOT, path, "page.tsx"))) as { default: (p: unknown) => Promise<ReactNode> };
  try {
    return { how: "ok", text: await html(await Page({ params: Promise.resolve({ id, invoice: id, rest: ["x"] }), searchParams: Promise.resolve(query) })) };
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    if (digest?.startsWith("NEXT_")) return { how: digest.split(";").slice(0, 3).join(" "), text: "" };
    return { how: `error: ${(e as Error).message}`, text: "" };
  }
}
const pages = () => readdirSync(ROOT, { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)page\.tsx$/.test(f)).map((f) => f.replace(/\/?page\.tsx$/, "")).sort();

// What each write sends: every id names a row of that clinic, everything else is a value the route accepts.
const NOW = new Date().toISOString(), DAY = NOW.slice(0, 10), REASON = "Diperiksa atas permintaan klinik";
const TOKEN = "A".repeat(43);
const common = (c: Clinic) => ({
  tenantId: c.tenant, tenant: c.tenant, id: c.row, noteId: c.row, changeId: c.row, invitationId: c.row, invoiceId: c.row, attemptId: c.row, staffId: c.row, sessionId: c.session ?? c.row, requestId: c.row,
  key: randomUUID(), reason: REASON, approve: true, on: true, name: "Rani Sintetis", email: "rani@klinik-sintetis.test", whatsapp: "+6281200000001", expected: "baru", minutes: 30,
});
const BODIES: Record<string, (c: Clinic) => object> = {
  "staff-invite-lookup": () => ({ token: TOKEN }), "staff-invite-accept": () => ({ token: TOKEN, password: "kuda-laut berenang 2026" }),
  "recovery-lookup": () => ({ token: TOKEN }), "recovery-use": () => ({ token: TOKEN, password: "kuda-laut berenang 2026" }),
  "tenant-create": (c) => ({ legalName: "PT Baru Sintetis", sak: "emkm", branchCode: "PST", branchName: "Pusat", timezone: "Asia/Jakarta", ownerName: "Rani Sintetis", ownerEmail: "rani@klinik-sintetis.test", demoId: c.row }),
  "clinic-contact-set": () => ({ position: "Manajer", seen: null }), "clinic-note-add": () => ({ body: "Klinik minta dihubungi besok" }), "clinic-note-withdraw": () => ({}),
  "clinic-name-change": () => ({ seen: "PT Tanpa Sesi", name: "PT Nama Baru" }), "clinic-name-decide": () => ({}), "clinic-name-cancel": () => ({}),
  "owner-invite": () => ({ ownerName: "Rani Sintetis", ownerEmail: "rani@klinik-sintetis.test" }), "owner-invite-approve": () => ({}), "owner-invite-cancel": () => ({}),
  "tenant-advance": () => ({ to: "live" }), "checklist-set": () => ({ item: "catalog", status: "done", note: "Sudah dicek" }), "session-end": () => ({}),
  "billing-request": () => ({ kind: "server_fee_change", amountRupiah: 900_000, effectiveMonth: "2027-06" }), "billing-decide": () => ({}), "billing-cancel": () => ({}), "billing-issue": () => ({}),
  "billing-note": () => ({ evidenceRef: "TIKET-1" }), "billing-decision-request": () => ({ kind: "vat", payload: { status: "non_pkp" }, evidence: "Surat 1", responsible: "", effectiveFrom: DAY }),
  "billing-decision-decide": () => ({}), "billing-decision-cancel": () => ({}), "billing-transfer-record": () => ({ amountRupiah: 1_000, receivedOn: DAY, sender: "PT Klinik", reference: "TRF1" }),
  "billing-transfer-decide": () => ({}), "billing-tax-invoice": () => ({ number: "0100000000000001", issuedOn: DAY }), "billing-slip-decide": () => ({}), "billing-review-set": () => ({ close: true, seen: 0 }),
  "staff-invite": () => ({ email: `tim${randomUUID().slice(0, 8)}@vendor-sintetis.test`, roles: ["support"] }), "staff-invite-renew": () => ({}), "staff-invite-cancel": () => ({}), "staff-state": () => ({ state: "active" }),
  "staff-roles": () => ({ roles: ["support"], expectedRoles: ["support"] }), "staff-review": () => ({ expectedRoles: ["support"] }),
  "recovery-ask": () => ({ requestId: null, vendorStaffId: null, reached: "phone", met: "video", nameOk: true, note: "Ponsel hilang" }), "recovery-decide": () => ({}), "recovery-cancel": () => ({}), "recovery-review": () => ({}),
  "domain-step": () => ({ step: "retry", scope: null }), "waba-connect": () => ({ code: "kode-sintetis" }), "waba-number": () => ({ branchId: null, coexistence: false, phone: "+6281200000002", phoneNumberId: "1234567890" }),
  "waba-check": () => ({}), "waba-end": () => ({}), "api-human": () => ({ hosts: ["klinik.test"], slot: 1 }), "api-key-withdraw": () => ({}),
  "notice-save": (c) => ({ id: null, version: 0, kind: "incident", title: "Gangguan antrean", body: "Antrean lambat dibuka.", audience: "chosen", clinics: [c.tenant], parts: ["app"], startsAt: null, endsAt: null }),
  "notice-update": () => ({ version: 1, state: "selesai", body: "Sudah pulih." }), "notice-incident": () => ({ version: 1, personal: false, knownAt: NOW }),
  "template-save": () => ({ kind: "kebijakan-privasi", body: "Teks kebijakan sintetis.", activate: false }), "profile-save": () => ({ fields: { website: "https://klinikmu.test" } }),
  "residency-opinion-set": () => ({ ref: "OP-1", date: DAY, outcome: "positive", sha256: "a".repeat(64) }), "evidence-submit": () => ({ obligation: "vendor_processor_agreement_template", sha256: "a".repeat(64) }),
  "evidence-decide": () => ({ obligation: "vendor_processor_agreement_template", sha256: "a".repeat(64), decision: "approve" }), "ip-enforcement-set": () => ({ on: false }), "ip-allowlist-set": () => ({ cidr: "198.51.100.0/24", label: "Kantor dua", add: true }),
  "support-open": () => ({ purpose: REASON, scope: ["public.branches"] }), "support-extend": () => ({}), "support-end": () => ({}),
  "lifecycle-request": () => ({ kind: "suspend" }), "closure-request": () => ({ noExport: "Klinik tidak meminta salinan", toldBy: "phone", toldOn: DAY }), "lifecycle-decide": () => ({}), "lifecycle-cancel": () => ({}),
  "demo-application-set": () => ({ state: "dihubungi", note: "Sudah ditelepon" }), "demo-application-add": () => ({ clinic: "Klinik Sintetis", city: "Bandung", branches: "1", role: "owner", system: "", notes: "", channel: "phone", agreedOn: DAY, followUpOn: null }),
  "demo-application-follow": () => ({ followUpOn: DAY, assignedTo: null, seenOn: null, seenBy: null }), "demo-application-clear": () => ({}), "demo-application-told": () => ({ phase: "offer", channel: "whatsapp" }),
  "flag-set": () => ({ key: "satusehat", decision: "DEC-001" }), "site-design-step": () => ({ step: "preview", design: "tenang", decision: "DEC-001" }), "audit-export": () => ({}),
};
async function send(action: string, c: Clinic, more: object = {}): Promise<{ status: number; text: string }> {
  const { POST } = await import("../../src/app/vendor/api/console/[action]/route");
  const r = await POST(new Request(`${ORIGIN}/vendor/api/console/${action}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "x-real-ip": IP }, body: JSON.stringify({ ...common(c), ...BODIES[action](c), ...more }) }),
    { params: Promise.resolve({ action }) });
  return { status: r.status, text: await r.text() };
}

// What the console shows about a clinic without a session, on purpose: which branches it has and its WhatsApp number (the vendor connects it), and who may
// call its public API. Nothing of a patient, a visit, a member of staff or money.
const SHOWN = ["branches.code", "branches.name", "branches.timezone", "public_api_access.human_hosts", "public_api_keys.hint", "public_api_keys.name", "public_api_keys.origins", "wa_numbers.phone_number"];
// The vendor's own notes, kept beside a clinic: who asked for a demo (0185: owner and onboarding only) and the note at a point of the setup list.
const OURS = /^(site_demo_applications|onboarding_checklist_items)\./;
const idOf = (r: { text: string }) => (JSON.parse(r.text) as { id: string }).id;
const session = async (id: string, role = "support") => { as(role); return open("sesi/[id]", id, {}); };

// The Owner of the second clinic says yes, with the clinic's own function.
async function approve(sessionId: string) {
  const db = testPool({ connectionString: h.ownerUrl(), max: 1 });
  const app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 1 });
  try {
    const accountId = (await h.admin.query(`insert into auth_user (name, email) values ('Owner', 'owner@klinik-sintetis.test') returning id`)).rows[0].id as string;
    const { staffId } = await createMembership(db, { tenantId: ended.tenant, accountId, displayName: "Owner Sintetis" });
    await assignRole(h.admin, { tenantId: ended.tenant, staffId, role: "owner" });
    const ctx = await resolveContext(app, accountId, { tenantId: ended.tenant, actingRole: "owner" });
    return await withTenantContext(app, ctx, (c) => decideScope(c, sessionId, true));
  } finally {
    await app.end();
    await db.end();
  }
}

describe("TEN-17: the console without a running support session", { timeout: 300_000 }, () => {
  it("every clinic table carries a row, so an answer without a clinic's data is not an empty clinic", () => {
    expect([...new Set(unfilled.map((u) => u.split(":")[0]))]).toEqual(["record_access_checks"]); // numbers only
    expect(new Set(filled).size).toBeGreaterThan(400);
    for (const t of ["patients", "visits", "examinations", "clinical_media", "invoices", "payments", "staff", "messages"]) expect(filled.filter((x) => x === t), t).toHaveLength(2);
  });

  it("a session shows rows only after the Owner approved it, only to who asked, and only until it ends", async () => {
    const scope = [...new Set(filled)].filter(viewable).map((t) => `public.${t}`);
    expect(scope.length).toBeGreaterThan(10);
    as("support");
    const asked = await send("support-open", ended, { scope });
    expect(JSON.parse(asked.text)).toMatchObject({ ok: true, state: "pending_approval" });
    ended.session = idOf(asked);
    const waits = await session(ended.session);
    expect([waits.how, marks(waits.text), waits.text.includes("menunggu persetujuan Owner klinik")]).toEqual(["ok", [], true]);

    expect(await approve(ended.session)).toEqual({ ok: true, decision: "approved" });
    const runs = await session(ended.session); // the control: the same page does show the clinic now
    expect(marks(runs.text)).toEqual(expect.arrayContaining(["branches.address", "rooms.name", "wa_templates.body"]));
    for (const role of ROLES.filter((r) => r !== "support")) expect(marks((await session(ended.session, role)).text), role).toEqual([]);

    // its time is over, and no sweep has marked it yet
    const shift = (by: string) => h.admin.query(`alter table support_sessions disable trigger support_sessions_guard;
      update support_sessions set activated_at = activated_at + interval '${by}', ends_at = ends_at + interval '${by}' where id = '${ended.session}';
      alter table support_sessions enable trigger support_sessions_guard`);
    await shift("-31 minutes");
    const late = await session(ended.session);
    expect([marks(late.text), late.text.includes("Sesi ini sudah berakhir")]).toEqual([[], true]);
    await shift("31 minutes");
    expect(marks((await session(ended.session)).text)).not.toEqual([]);

    as("support");
    expect((await send("support-end", ended)).status).toBe(200);
    const over = await session(ended.session);
    expect([over.how, marks(over.text), over.text.includes("Sesi ini sudah berakhir")]).toEqual(["ok", [], true]);
    as("support");
    expect((await send("support-extend", ended)).status).toBe(403);
    expect((await send("support-end", ended)).status).toBe(404);
    expect((await session(none.row)).how).toBe("NEXT_HTTP_ERROR_FALLBACK 404"); // an id that is no session
  });

  it("no page names more of either clinic than SHOWN, for any role", async () => {
    const seen = new Set<string>(), broken = new Set<string>();
    for (const c of [none, ended]) for (const role of ROLES) {
      as(role);
      for (const path of pages()) for (const id of [c.tenant, c.row]) {
        const r = await open(path, id, { tenant: c.tenant, klinik: c.tenant });
        if (r.how.startsWith("error")) broken.add(`${path} ${r.how}`);
        const all = marks(r.text), ours = all.filter((m) => OURS.test(m));
        if (ours.length) expect(["platform_owner", "onboarding"], `${path}: ${ours}`).toContain(role);
        for (const m of all) if (!OURS.test(m)) seen.add(m);
      }
    }
    expect([...broken]).toEqual([]);
    expect([...seen].sort()).toEqual(SHOWN);
  });

  it("no action answers with anything of either clinic, for any role", async () => {
    const source = readFileSync(join(ROOT, "api/console/[action]/route.ts"), "utf8");
    const actions = [...new Set([...source.matchAll(/(?:case |action === )"([a-z0-9-]+)"/g)].map((m) => m[1]))].sort();
    expect(Object.keys(BODIES).sort()).toEqual(actions);
    const reached = new Set<string>();
    for (const c of [none, ended]) for (const role of ROLES) for (const a of actions) {
      if (a === "support-open") continue; // it would start the next session; above
      as(role);
      const r = await send(a, c);
      expect(marks(r.text), `${a} as ${role}: ${r.text.slice(0, 200)}`).toEqual([]);
      if (r.status !== 400) reached.add(a);
    }
    expect(actions.filter((a) => !reached.has(a))).toEqual(["support-open"]); // the others passed the shape check for some role
  });

  it("the tax slip of a clinic is only for the roles that keep the bills, and a signed-out person gets nothing", async () => {
    const { GET } = await import("../../src/app/vendor/tagihan/bukti-potong/[id]/route");
    const get = async (id: string) => { const r = await GET(new Request(`${ORIGIN}/vendor/tagihan/bukti-potong/${id}`, { headers: { "x-real-ip": IP } }), { params: Promise.resolve({ id }) }); return { status: r.status, text: await r.text() }; };
    for (const c of [none, ended]) for (const role of ROLES) {
      as(role);
      const r = await get(c.row);
      expect([[403, 404].includes(r.status), marks(r.text)], role).toEqual([true, []]);
    }
    who.token = "";
    expect((await get(none.row)).status).toBe(401);
    for (const path of pages()) {
      const r = await open(path, none.tenant, {});
      expect([path, marks(r.text)]).toEqual([path, []]);
    }
    for (const a of ["tenant-advance", "support-open", "audit-export"]) expect((await send(a, none)).status, a).toBe(401);
  });

  it("Sesi Dukungan offers only kinds the console can show (UX-44)", async () => {
    as("support");
    const r = await open("sesi", none.tenant, {});
    expect(r.how).toBe("ok");
    const start = r.text.indexOf('aria-label="Ajukan sesi"');
    const end = r.text.indexOf("</form>", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const form = r.text.slice(start, end);
    const shown = (await h.admin.query<{ table_name: string }>(`select table_name from support_object_kinds where support_class <> 'never'`)).rows.filter((x) => viewable(x.table_name));
    expect(shown.length).toBeGreaterThan(10);
    expect([...form.matchAll(/type="checkbox"/g)]).toHaveLength(shown.length);
    expect(form).toContain("Riwayat pengaturan");
    expect(form).not.toContain("Shift kasir");
  });
});
