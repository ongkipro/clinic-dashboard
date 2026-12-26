// AU-growth-vendor-2 (0554): the company name of a clinic. Right at creation; changed by one person until the first KlinikMu bill, by two afterwards;
// every name stays in the history and a bill keeps the name it was issued to. Synthetic data (MIG-2).
import { randomBytes } from "node:crypto";
import { createElement as h$ } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { ClinicNameSection } from "../../src/app/vendor/tenant/[id]/clinic-name";
import { matterView } from "../../src/modules/vendor/home/labels";
import { assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { bootstrapVendor, createVendorStaff } from "../../src/modules/vendor/staff/staff";
import { LEGAL_NAME, legalName, legalNameFault, legalNameOk } from "../../src/modules/vendor/tenants/legal-name";
import { cancelClinicName, changeClinicName, clinicNames, decideClinicName, type NameChange, serverBillNames } from "../../src/modules/vendor/tenants/names";
import { createTenant, type NewTenant } from "../../src/modules/vendor/tenants/tenants";
import { createHarness, type Harness, testPool } from "../rls/harness";

const IP = "203.0.113.10";
const WHY = "Salah ketik saat klinik ditambahkan";
let h: Harness; let consoleDb: pg.Pool; let app: pg.Pool; let n = 0;
type Who = { token: string; ip: string };
let po: Who; let po2: Who; let onb: Who; let onb2: Who; let fin: Who; let sup: Who; let aud: Who; let onbStaff: string;

const account = async () => (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, true) returning id`, [`cn${++n}@vendor-sintetis.test`])).rows[0].id as string;
async function session(acc: string, ago = "0 minutes"): Promise<Who> {
  const token = `tok${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now() - $3::interval)`, [acc, token, ago]);
  return { token, ip: IP };
}
const input = (legal: string): NewTenant => ({ legalName: legal, sak: "emkm", branchCode: "PST", branchName: "Cabang Pusat", timezone: "Asia/Jakarta", ownerName: "Ibu Pemilik Sintetis", ownerEmail: `pemilik${++n}@klinik-sintetis.test` });
async function clinic(legal: string): Promise<string> {
  const r = await createTenant(consoleDb, onb, input(legal));
  if (!r.ok) throw new Error(JSON.stringify(r));
  return (r.data as { tenant_id: string }).tenant_id;
}
const nameOf = async (t: string) => (await h.admin.query(`select legal_name from tenants where id = $1`, [t])).rows[0].legal_name as string;
const names = async (t: string, who = po) => { const r = await clinicNames(consoleDb, who, t); if (!r.ok) throw new Error(r.reason); return r.data; };
const change = (who: Who, t: string, to: string, over: { seen?: string; reason?: string } = {}) => (over.seen === undefined ? nameOf(t) : Promise.resolve(over.seen)).then((seen) => changeClinicName(consoleDb, who, t, seen, to, over.reason ?? WHY));
const matters = async (who: string, roles: string[]) => (await h.admin.query(`select object_id, waits from vendor_home_queue($1, $2, now()) where kind = 'clinic_name'`, [who, roles])).rows;
async function bill(t: string): Promise<string> {
  await h.admin.query(`alter table vendor_invoices disable trigger user`);
  try {
    return (await h.admin.query(`insert into vendor_invoices (tenant_id, number, kind, period, service_from, service_to, issue_date, due_date, fee_source, fee_amount, proration, amount_rupiah, vat_rupiah, total_rupiah, tax_basis, created_by)
      values ($1, $2, 'monthly', $3, '2026-12-01', '2026-12-31', '2026-12-01', '2026-12-10', 'default', 1000000, '{}', 1000000, 0, 1000000, '{}', 'uji') returning id`, [t, `VND-209902-${7000 + ++n}`, `20${20 + (n % 60)}-01`])).rows[0].id;
  } finally {
    await h.admin.query(`alter table vendor_invoices enable trigger user`);
    await h.admin.query(`alter table vendor_invoices enable always trigger vendor_invoices_guard`);
  }
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 3 });
  consoleDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 3 }, VENDOR_GROUP_ROLE);
  const op = testPool({ connectionString: h.ownerUrl(), max: 1 });
  const c = await op.connect();
  try {
    const PO = await account();
    await bootstrapVendor(c, PO, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
    const make = async (label: string, role: string) => { const a = await account(); await createVendorStaff(c, { accountId: PO, ip: IP, mfaAt: new Date() }, a, label, [role] as never); return a; };
    po = await session(PO);
    po2 = await session(await make("Pemilik Platform Kedua", "platform_owner"));
    const o = await make("Onboarding Satu", "onboarding");
    onb = await session(o);
    onbStaff = (await h.admin.query(`select id from vendor_staff where account_id = $1`, [o])).rows[0].id;
    onb2 = await session(await make("Onboarding Dua", "onboarding"));
    fin = await session(await make("Keuangan Vendor", "vendor_finance"));
    sup = await session(await make("Dukungan Vendor", "support"));
    aud = await session(await make("Auditor Vendor", "vendor_auditor"));
  } finally {
    c.release();
    await op.end();
  }
}, 300_000);
afterAll(async () => { await consoleDb?.end(); await app?.end(); await h?.close(); });

describe("the rule of the name", () => {
  const cases: [string, string, boolean][] = [
    ["PT Klinik Anggrek", "PT Klinik Anggrek", true], ["PT. Klinik  Anggrek ", "PT Klinik Anggrek", true], ["pt klinik anggrek", "PT klinik anggrek", true], ["yayasan Sehat", "Yayasan Sehat", true],
    ["CV A&B, Cantik (Bali)", "CV A&B, Cantik (Bali)", true], ["Klinik Anggrek", "Klinik Anggrek", false], ["PT", "PT", false], ["", "", false], ["PTKlinik", "PTKlinik", false], ["PT <b>x</b>", "PT <b>x</b>", false],
  ];
  it("is the same in the form and in the database, 'PT.' and 'pt' included", async () => {
    for (const [typed, stored, ok] of cases) {
      expect([legalName(typed), legalNameOk(typed)], typed).toEqual([stored, ok]);
      expect((await h.admin.query(`select clinic_legal_name($1) as n, clinic_legal_name_ok(clinic_legal_name($1)) as ok`, [typed])).rows[0], typed).toEqual({ n: stored, ok });
    }
    expect(LEGAL_NAME.test("PT Klinik Anggrek")).toBe(true);
    expect([legalNameFault("Klinik Anggrek"), legalNameFault("pt. Klinik #1")]).toEqual([expect.stringContaining("harus diawali PT"), expect.stringContaining("huruf, angka")]); // the words name what is wrong
  });
  it("a clinic is not added with a wrong name, and nothing of it is kept", async () => {
    const before = (await h.admin.query(`select count(*)::int c from tenants_registry`)).rows[0].c;
    for (const bad of ["Klinik Tanpa Bentuk", "PT", "audit fwhi1"]) expect(await createTenant(consoleDb, onb, input(bad)), bad).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT", reason: "invalid_legal_name" });
    expect((await h.admin.query(`select count(*)::int c from tenants_registry`)).rows[0].c).toBe(before);
    expect(await nameOf(await clinic("PT. Klinik  Rapi"))).toBe("PT Klinik Rapi");
  });
});

describe("before the first bill", () => {
  it("Onboarding changes it alone, at once; pressed twice it is one change; the old name stays in the history", async () => {
    const t = await clinic("PT Klinik Slaah");
    const [a, b] = await Promise.all([1, 2].map(() => change(onb, t, "PT. Klinik Salah Ketik", { seen: "PT Klinik Slaah" })));
    expect([a, b]).toMatchObject([{ ok: true, data: { state: "applied" } }, { ok: true, data: { state: "applied" } }]);
    expect(await nameOf(t)).toBe("PT Klinik Salah Ketik");
    const got = await names(t);
    expect(got).toMatchObject({ billed: false, bills: {}, rows: [{ old_name: "PT Klinik Slaah", new_name: "PT Klinik Salah Ketik", state: "applied", requested_by: "Onboarding Satu", decided_by: null, mine: false }] });
    expect(got.rows).toHaveLength(1);
    expect((await h.admin.query(`select type, recipient_role from notifications where tenant_id = $1`, [t])).rows).toEqual([{ type: "clinic_renamed", recipient_role: "owner" }]);
    expect((await h.admin.query(`select reason_code from vendor_actions where tenant_id = $1 and action = 'clinic_name_change' and outcome = 'success'`, [t])).rows).toEqual([{ reason_code: "applied" }]);
  });
  it("refuses a wrong name, the same name, no reason, a name read from an old page, other roles, an old sign-in and a closed clinic", async () => {
    const t = await clinic("PT Klinik Tetap");
    const why = async (x: ReturnType<typeof change>) => { const r = await x; return r.ok ? "ok" : r.reason; };
    expect(await why(change(onb, t, "Klinik Tetap Jaya"))).toBe("invalid_legal_name");
    expect(await why(change(onb, t, "PT.  Klinik Tetap"))).toBe("same_name");
    expect(await why(change(onb, t, "PT Klinik Tetap Jaya", { reason: "salah" }))).toBe("invalid_input");
    expect(await why(change(onb, t, "PT Klinik Tetap Jaya", { seen: "PT Klinik Lama" }))).toBe("name_moved");
    for (const who of [fin, sup, aud]) expect(await why(change(who, t, "PT Klinik Tetap Jaya"))).toBe("role_not_held");
    expect(await why(change({ token: "x".repeat(40), ip: IP }, t, "PT Klinik Tetap Jaya"))).toBe("no_session");
    expect(await why(changeClinicName(consoleDb, onb, null, "x", "PT Klinik Tetap Jaya", WHY) as never)).toBe("not_found");
    expect(await nameOf(t)).toBe("PT Klinik Tetap");
    await expect(app.query(`select vendor_console_clinic_name_change('a', 'b', $1, 'c', 'PT D', 'e')`, [t])).rejects.toMatchObject({ code: "42501" });
  });
});

describe("after the first bill", () => {
  it("one asks and another Pemilik Platform approves; the bill keeps its name; the clinic reads the same; another clinic sees nothing", async () => {
    const t = await clinic("PT Klinik Lama Sintetis"); const other = await clinic("PT Klinik Lain Sintetis");
    const old = await bill(t);
    const r = await change(onb, t, "PT Klinik Baru Sintetis");
    expect(r).toMatchObject({ ok: true, data: { state: "pending" } });
    const id = (r as { data: { id: string } }).data.id;
    expect(await change(onb, t, "PT Klinik Baru Sintetis")).toMatchObject({ ok: true, data: { id, state: "pending" } }); // pressed twice
    expect(await change(po, t, "PT Klinik Ketiga Sintetis")).toMatchObject({ ok: false, reason: "already_pending" });
    expect(await nameOf(t)).toBe("PT Klinik Lama Sintetis");
    // on Beranda and in the bell of the console
    expect(await matters(onbStaff, ["onboarding"])).toEqual([{ object_id: id, waits: true }]);
    expect(await matters("00000000-0000-7000-8000-000000000001", ["platform_owner"])).toEqual([{ object_id: id, waits: false }]);
    expect(await matters("00000000-0000-7000-8000-000000000001", ["onboarding"])).toEqual([]);
    expect(matterView({ kind: "clinic_name", id, tenant_id: t, tenant: "PT Klinik Lama Sintetis", since: null, due: null, n: 1, detail: null, waits: false }, new Date())).toMatchObject({ title: "Perubahan nama klinik menunggu persetujuan", href: `/vendor/tenant/${t}` });

    expect(await decideClinicName(consoleDb, onb2, id, true, "")).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await decideClinicName(consoleDb, po, id, false, "")).toMatchObject({ ok: false, reason: "invalid_input" });
    const both = await Promise.all([decideClinicName(consoleDb, po, id, true, ""), decideClinicName(consoleDb, po2, id, true, "")]);
    expect(both.map((x) => (x.ok ? x.data.state : x.reason)).sort()).toEqual(["already_decided", "applied"]);
    expect(await nameOf(t)).toBe("PT Klinik Baru Sintetis");
    const later = await bill(t);
    const got = await names(t);
    expect(got.bills).toEqual({ [old]: "PT Klinik Lama Sintetis" });
    expect(got.bills[later]).toBeUndefined();
    expect((await names(other)).bills).toEqual({});

    // the clinic's Tagihan Server: its own bills only, and only for the roles of that page
    await h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = any($1)`, [[t, other]]).catch(() => undefined);
    const own = testPool({ connectionString: h.ownerUrl(), max: 1 });
    const read = async (tenant: string, role: Role) => {
      const acc = await account();
      const { staffId } = await createMembership(own, { tenantId: tenant, accountId: acc, displayName: "X" });
      await assignRole(h.admin, { tenantId: tenant, staffId, role });
      return withTenantContext(app, await resolveContext(app, acc, { tenantId: tenant, actingRole: role }), (db) => serverBillNames(db));
    };
    expect(await read(t, "finance")).toEqual({ [old]: "PT Klinik Lama Sintetis" });
    expect(await read(other, "finance")).toEqual({});
    await expect(read(t, "marketing")).rejects.toMatchObject({ code: "42501" });
    await own.end();
  });
  it("the one who asked never approves, may take it back, and a refusal keeps the name with its reason", async () => {
    const t = await clinic("PT Klinik Dua Orang"); await bill(t);
    const ask = async (who: Who, to: string) => ((await change(who, t, to)) as { data: { id: string } }).data.id;
    const a = await ask(po, "PT Klinik Dua Orang Baru");
    expect(await decideClinicName(consoleDb, po, a, true, "")).toMatchObject({ ok: false, reason: "approver_is_requester" });
    expect(await cancelClinicName(consoleDb, po2, a)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await cancelClinicName(consoleDb, po, a)).toMatchObject({ ok: true });
    const b = await ask(onb, "PT Klinik Dua Orang Baru");
    expect(await decideClinicName(consoleDb, po2, b, false, "Belum ada akta perubahan")).toMatchObject({ ok: true, data: { state: "rejected" } });
    expect(await nameOf(t)).toBe("PT Klinik Dua Orang");
    expect((await names(t)).rows.map((x) => [x.state, x.decision_reason])).toEqual([["rejected", "Belum ada akta perubahan"], ["cancelled", null]]);
  });
  it("the history is only added to", async () => {
    const id = (await h.admin.query(`select id from tenant_name_changes where state = 'applied' limit 1`)).rows[0].id;
    for (const q of [`update tenant_name_changes set new_name = 'PT Lain Lagi' where id = $1`, `delete from tenant_name_changes where id = $1`]) await expect(h.admin.query(q, [id])).rejects.toMatchObject({ code: "42501" });
    await expect(h.admin.query(`truncate tenant_name_changes`)).rejects.toMatchObject({ code: "42501" });
    for (const pool of [app, consoleDb]) await expect(pool.query(`select 1 from tenant_name_changes`)).rejects.toMatchObject({ code: "42501" });
  });
});

describe("the part of the clinic's page", () => {
  const row = (over: Partial<NameChange> = {}) => ({ id: "1", old_name: "PT Lama", new_name: "PT Baru", reason: WHY, state: "pending" as const, mine: false, requested_by: "Ani", requested_at: "2026-12-25T00:00:00Z", decided_by: null, decided_at: null, decision_reason: null, at: "25 Des", decidedAt: null, ...over });
  const html = (roles: string[], rows: ReturnType<typeof row>[], closed = false) => renderToStaticMarkup(h$(ClinicNameSection, { tenantId: "t", name: "PT Lama", closed, billed: true, roles, rows }));
  it("offers each role what it may do", () => {
    expect(html(["onboarding"], [])).toContain("Ubah Nama");
    for (const [roles, closed] of [[["support"], false], [["vendor_finance"], false], [["platform_owner"], true]] as const) expect(html([...roles], [], closed)).not.toContain("Ubah Nama");
    expect(html(["platform_owner"], [row()])).toContain("Setujui");
    expect(html(["platform_owner"], [row({ mine: true })])).not.toContain("Setujui");
    expect(html(["platform_owner"], [row({ mine: true })])).toContain("Batalkan Pengajuan");
    expect(html(["onboarding"], [row()])).toContain("Menunggu Pemilik Platform");
    expect(html(["onboarding"], [row()])).not.toContain("Ubah Nama");
  });
});
