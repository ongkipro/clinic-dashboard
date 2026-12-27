// VW-3 (drizzle/0466): the KlinikMu team connects a clinic's WhatsApp from the console: account, numbers, look again, end, all on the mock Graph port
// (DEC-082). Refused: a role without the right, another clinic's branch, a second account, an account of another clinic, production. A second press
// makes nothing twice, and no token or PIN is answered, logged or stored in the clear.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { parseWhatsappConfig, setWhatsappConfigForTests } from "../../src/modules/messaging/cloud/config";
import { consoleWaba, consoleWabaCheck, consoleWabaConnect, consoleWabaEnd, consoleWabaNumber, wabaConnectable } from "../../src/modules/messaging/waba/console";
import { fixtureToken } from "../../src/modules/messaging/waba/fixtures";
import { createLiveWabaPort } from "../../src/modules/messaging/waba/live";
import { mockWabaGraphPort } from "../../src/modules/messaging/waba/mock";
import type { Result } from "../../src/modules/vendor/tenants/tenants";
import { bootstrapVendor, createVendorStaff } from "../../src/modules/vendor/staff/staff";
import { ACCESS, BUSINESS, ENV, graph, NUMBER, PHONE } from "../messaging/waba-graph";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
const IP = "203.0.113.10";
let h: Harness, desk: pg.Pool, owner: pg.Pool;
let n = 0;
type Person = { token: string; ip: string; acc: string };
type Clinic = { id: string; b1: string; b2: string; b3: string };
let po: Person, onb: Person, sup: Person, fin: Person, aud: Person, A: Clinic, B: Clinic;

async function clinic(state = "live"): Promise<Clinic> {
  const id = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [id, `PT Klinik Konsol ${++n}`]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Makassar', 'Jl. Uji') returning id`, [id, c, `Cabang ${c}`])).rows[0].id as string;
  return { id, b1: await br("KW1"), b2: await br("KW2"), b3: await br("KW3") };
}
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 4)]]) });
  h = await createHarness();
  desk = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 4 }, VENDOR_GROUP_ROLE);
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const person = async (role: string): Promise<Person> => {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [`Tim ${role}`, `tim-wa-${++n}@klinikmu-sintetis.test`])).rows[0].id;
    const c = await owner.connect();
    try {
      if (role === "boot") await bootstrapVendor(c, acc, "Rani Pemilik", "203.0.113.0/24", "Kantor");
      else await createVendorStaff(c, { accountId: po.acc, ip: IP, mfaAt: new Date() }, acc, `Tim ${role}`, [role as "support"]);
    } finally { c.release(); }
    const token = `tok${randomBytes(16).toString("hex")}`;
    await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now())`, [acc, token]);
    return { token, ip: IP, acc };
  };
  po = await person("boot"); onb = await person("onboarding"); sup = await person("support"); fin = await person("vendor_finance"); aud = await person("vendor_auditor");
  A = await clinic(); B = await clinic();
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  for (const p of [owner, desk]) await p?.end();
  await h?.close();
});
const key = () => crypto.randomUUID();
const why = async (p: Promise<Result<unknown>>) => { const r = await p; return r.ok ? "ok" : (r.reason ?? r.code); };
const num = (branchId: string | null = null) => ({ phoneNumber: `+62813${String(5000000 + ++n)}`, phoneNumberId: `8${String(Date.now()).slice(-9)}${n}`, branchId, isCoexistence: false });
const count = async (t: string, c: Clinic) => (await h.admin.query(`select count(*)::int c from ${t} where tenant_id = $1`, [c.id])).rows[0].c as number;
const view = async (p: Person, c: Clinic) => { const r = await consoleWaba(desk, p, c.id); if (!r.ok) throw new Error(r.reason); return r.data; };

describe("the whole way on the mock", () => {
  const port = mockWabaGraphPort();
  const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const said: unknown[] = [];

  it("connect: once for one filled form, also pressed twice at the same moment; a second account is refused", async () => {
    expect((await view(sup, A)).waba).toBeNull();
    const k = key();
    const both = await Promise.all([consoleWabaConnect(desk, onb, A.id, k, "code-unverified", port), consoleWabaConnect(desk, onb, A.id, k, "code-unverified", port)]);
    said.push(...both);
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect(await count("waba_accounts", A)).toBe(1);
    expect(await count("token_vault", A)).toBe(1);
    expect(await why(consoleWabaConnect(desk, onb, A.id, key(), "code-unverified", port))).toBe("waba_exists");
    expect((await h.admin.query(`select started_by, started_as, state from waba_accounts where tenant_id = $1`, [A.id])).rows).toEqual([{ started_by: null, started_as: "vendor", state: "app_subscribed" }]);
  });

  it("number: one row and one registration for one form; its branch leaves the choice; the third waits for Meta's verification", async () => {
    const [k, x] = [key(), num(A.b1)];
    for (let i = 0; i < 2; i++) { const r = await consoleWabaNumber(desk, onb, A.id, k, x, port); said.push(r); expect(r.ok).toBe(true); }
    expect(await count("wa_numbers", A)).toBe(1);
    expect(await count("waba_routes", A)).toBe(1);
    expect(port.calls.filter((c) => c === "registerNumber")).toHaveLength(1);
    // the answer was lost and the form changed: another number, branch, Meta id or way of use under the same key is refused, and nothing is added
    for (const o of [{ phoneNumber: "+6281399990001" }, { phoneNumberId: "899990001" }, { branchId: A.b2 }, { branchId: null }, { isCoexistence: true }])
      expect(await why(consoleWabaNumber(desk, onb, A.id, k, { ...x, ...o }, port)), JSON.stringify(o)).toBe("key_reused");
    expect(await count("wa_numbers", A)).toBe(1);
    const v = await view(po, A);
    said.push(v);
    expect(v.numbers).toMatchObject([{ phone_number: x.phoneNumber, branch: "Cabang KW1", state: expect.stringMatching(/^(display_name_pending|active)$/) }]);
    expect(v.free_branches.map((b) => b.id).sort()).toEqual([A.b2, A.b3].sort());
    expect(v.brand_free).toBe(true);
    expect(await why(consoleWabaNumber(desk, onb, A.id, key(), num(A.b1), port))).toBe("waba_branch_taken");
    expect(await why(consoleWabaNumber(desk, onb, A.id, key(), { ...num(A.b2), phoneNumber: x.phoneNumber }, port))).toBe("waba_number_taken");
    expect(await why(consoleWabaNumber(desk, onb, A.id, key(), num(), port))).toBe("ok");
    expect(await why(consoleWabaNumber(desk, onb, A.id, key(), num(A.b2), port))).toBe("waba_verify_first");
  });

  it("Meta does not answer: the number stands and waits; looking again registers it", async () => {
    const mute = { ...port, registerNumber: async () => { throw new Error("timeout"); } };
    expect(await why(consoleWabaConnect(desk, po, B.id, key(), "code-verified", port))).toBe("ok");
    expect(await why(consoleWabaNumber(desk, po, B.id, key(), num(B.b1), mute))).toBe("waba_number_waits");
    expect((await view(sup, B)).numbers.map((x) => x.state)).toEqual(["number_pending_registration"]);
    expect(await why(consoleWabaCheck(desk, sup, B.id, port))).toBe("ok"); // support may look again
    expect((await view(sup, B)).numbers.map((x) => x.state)).not.toContain("number_pending_registration");
    expect(await why(consoleWabaCheck(desk, sup, B.id, mockWabaGraphPort({ statusStep: () => "red" })))).toBe("ok");
    expect((await view(sup, B)).numbers.map((x) => [x.state, x.quality])).toEqual([["quality_restricted", "red"]]);
  });

  it("nobody else: finance, auditor and support change nothing, another clinic's branch or account is refused, nor a clinic that left", async () => {
    for (const p of [fin, aud]) {
      expect(await why(consoleWaba(desk, p, A.id))).toBe("role_not_held");
      expect(await why(consoleWabaCheck(desk, p, A.id, port))).toBe("role_not_held");
    }
    for (const p of [fin, aud, sup]) {
      expect(await why(consoleWabaConnect(desk, p, A.id, key(), "code-verified-2", port))).toBe("role_not_held");
      expect(await why(consoleWabaNumber(desk, p, A.id, key(), num(A.b2), port))).toBe("role_not_held");
      expect(await why(consoleWabaEnd(desk, p, A.id, "Uji penolakan"))).toBe("role_not_held");
    }
    expect(await why(consoleWabaNumber(desk, po, B.id, key(), num(A.b2), port))).toBe("not_found");
    const c = await clinic();
    expect(await why(consoleWabaConnect(desk, po, c.id, key(), "code-unverified", port))).toBe("waba_taken");
    expect(await why(consoleWabaConnect(desk, po, c.id, key(), "bukan-kode", port))).toBe("waba_code_refused");
    expect(await why(consoleWabaNumber(desk, po, c.id, key(), num(c.b1), port))).toBe("waba_none");
    expect(await count("waba_accounts", c)).toBe(0);
    expect(await why(consoleWabaConnect(desk, po, crypto.randomUUID(), key(), "code-verified-2", port))).toBe("not_found");
    expect(await why(consoleWabaConnect(desk, po, (await clinic("suspended")).id, key(), "code-verified-2", port))).toBe("waba_clinic_state");
    // a console login has no other way to these tables
    for (const t of ["waba_accounts", "wa_numbers", "token_vault"]) expect(await desk.query(`select 1 from ${t}`).then(() => "read", (e) => e.code)).toBe("42501");
  });

  it("production refuses before Meta is asked", async () => {
    const c = await clinic();
    const p = mockWabaGraphPort();
    process.env.DEPLOY_ENV = "production";
    try {
      expect(await why(consoleWabaConnect(desk, po, c.id, key(), "code-verified-2", p))).toBe("waba_live_missing");
    } finally { process.env.DEPLOY_ENV = "local"; }
    expect(p.calls).toEqual([]);
  });
  it("with WHATSAPP_* set production takes Meta's own answers: account, number and state, from the business id alone; a wrong number is refused before it is stored", async () => {
    const c = await clinic(), g = graph(), live = createLiveWabaPort(parseWhatsappConfig(ENV)!, g.f);
    process.env.DEPLOY_ENV = "production";
    setWhatsappConfigForTests(parseWhatsappConfig(ENV));
    try {
      expect(wabaConnectable()).toBe(true);
      expect(await why(consoleWabaConnect(desk, onb, c.id, key(), BUSINESS, live))).toBe("ok");
      const own = { phoneNumber: PHONE, phoneNumberId: NUMBER, branchId: c.b1, isCoexistence: false };
      for (const [o, reason] of [[{ phoneNumber: "+6281300000999" }, "waba_number_unknown"], [{ isCoexistence: true }, "waba_app_number"]] as const) expect(await why(consoleWabaNumber(desk, onb, c.id, key(), { ...own, ...o }, live))).toBe(reason);
      expect(await count("wa_numbers", c)).toBe(0);
      expect(await why(consoleWabaNumber(desk, onb, c.id, key(), own, live))).toBe("ok");
      expect(await count("waba_routes", c)).toBe(1);
      expect(await why(consoleWabaCheck(desk, sup, c.id, live))).toBe("ok");
      expect((await view(sup, c)).waba).toMatchObject({ verification: "verified", limit: 250 });
      expect((await h.admin.query(`select encrypted_token t from token_vault where tenant_id = $1`, [c.id])).rows[0].t).not.toContain(ACCESS);
      expect(quiet.mock.calls.flat().map(String).join(" ")).not.toContain(ACCESS);
    } finally { process.env.DEPLOY_ENV = "local"; setWhatsappConfigForTests(null); }
  });

  it("the end: with a reason, the owner is told, the clinic reads who did what; then it can be connected again", async () => {
    expect(await why(consoleWabaEnd(desk, po, A.id, "ya"))).toBe("invalid_input");
    expect(await why(consoleWabaEnd(desk, po, A.id, "Klinik ganti akun Meta"))).toBe("ok");
    expect(await why(consoleWabaEnd(desk, po, A.id, "Klinik ganti akun Meta"))).toBe("waba_none");
    expect((await view(po, A)).waba).toMatchObject({ state: "revoked", end_note: "Klinik ganti akun Meta" });
    expect((await h.admin.query(`select count(*)::int c from waba_routes where tenant_id = $1 and active`, [A.id])).rows[0].c).toBe(0);
    expect((await h.admin.query(`select recipient_role from notifications where tenant_id = $1 and type = 'waba_revoked'`, [A.id])).rows).toEqual([{ recipient_role: "owner" }]);
    const seen = (await h.admin.query(`select distinct object_kind from audit_events where tenant_id = $1 and acting_role like 'vendor:%' and outcome = 'success' order by 1`, [A.id])).rows.map((r) => r.object_kind);
    expect(seen).toEqual(["waba_check", "waba_connect", "waba_end", "waba_number"]);
    expect(await why(consoleWabaConnect(desk, onb, A.id, key(), "code-unverified", port))).toBe("ok");
  });

  it("no token or PIN is answered, logged or stored in the clear", async () => {
    const token = fixtureToken("code-unverified");
    const db = JSON.stringify([(await h.admin.query(`select * from vendor_actions`)).rows, (await h.admin.query(`select * from audit_events where tenant_id = any($1)`, [[A.id, B.id]])).rows,
      (await h.admin.query(`select payload from domain_events where tenant_id = any($1)`, [[A.id, B.id]])).rows, (await h.admin.query(`select encrypted_token from token_vault`)).rows]);
    for (const text of [JSON.stringify(said), JSON.stringify(quiet.mock.calls), db]) expect(text).not.toContain(token);
    expect(JSON.stringify(said)).not.toMatch(/v1\.1\.|encrypted|pin/);
    // a plain token in a stray field is refused by the definer
    const r = (await desk.query(`select vendor_console_waba_save($1, $2, $3, 'check', null, $4::jsonb) as r from (select set_config('app.deploy_env', 'local', true) offset 0) e`, [po.token, IP, A.id, JSON.stringify({ access_token: token })])).rows[0].r;
    expect(r).toMatchObject({ ok: false, reason: "invalid_input" });
    quiet.mockRestore();
  });
});
