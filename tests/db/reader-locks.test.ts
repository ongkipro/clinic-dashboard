// 0364 and 0365 (s-speed): a page that only reads does not wait for a writer of the clinic, and still refuses whom it refused; the rule of the read
// policies (stock_member_now) keeps its answers now that its plan is kept.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE } from "../../src/db/rls/context";
import { assignBranch, assignRole, createMembership } from "../../src/modules/org/identity";
import { createHarness, type Harness, testClient, testPool } from "../rls/harness";

const READERS = ["kasir_reader", "lead_reader", "material_reader", "template_reader", "stock_cost_reader", "stock_reader", "campaign_workspace_list", "campaigns_list",
  "control_lines", "discount_manual_list", "followup_get", "followup_list", "free_work_list", "inbox_list", "inbox_thread_get", "invoice_get", "package_contents_get",
  "package_sharing_get", "promo_codes_list", "stock_branch_overview", "stock_item_profile_list", "stock_sample_list", "survey_list", "survey_summary", "target_list",
  "target_mine", "tax_profile_get", "wa_templates_list", "automation_log_list"];
type P = { tenantId: string; staffId: string; membershipId: string; role: Role; branch: string };
let h: Harness; let ownerPool: pg.Pool; let writer: pg.Client; let reader: pg.Client; let n = 0;
let a: { tenantId: string; branch: string }; let other: typeof a; let owner: P; let fo: P;

async function tenant() {
  const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Sintetis ${++n}`]);
  return { tenantId, branch: (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'Cabang', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string };
}
async function person(t: typeof a, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`reader${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId, membershipId } = await createMembership(ownerPool, { tenantId: t.tenantId, accountId: acc, displayName: `Staf ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (role !== "owner") await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branch });
  return { tenantId: t.tenantId, staffId, membershipId, role, branch: t.branch };
}
const bind = (c: pg.Client, p: P) => c.query(
  `select set_config('app.tenant_id', $1, true), set_config('app.allowed_branch_ids', $4, true), set_config('app.active_branch_id', $5, true),
          set_config('app.staff_id', $2, true), set_config('app.roles', $3, true), set_config('lock_timeout', '700ms', true)`,
  [p.tenantId, p.staffId, p.role, p.role === "owner" ? "*" : p.branch, p.role === "owner" ? "" : p.branch]);
/** The answer of one statement as `p`, or its error code. */
async function ask(p: P, sql: string, args: unknown[] = []) {
  await reader.query("begin");
  try {
    await bind(reader, p);
    return (await reader.query(sql, args)).rows[0];
  } catch (e) {
    return (e as { code?: string }).code;
  } finally {
    await reader.query("rollback");
  }
}

beforeAll(async () => {
  h = await createHarness();
  ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const url = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  [writer, reader] = [testClient({ connectionString: url }), testClient({ connectionString: url })];
  await Promise.all([writer.connect(), reader.connect()]);
  a = await tenant();
  other = await tenant();
  owner = await person(a, "owner");
  fo = await person(a, "fo_cashier");
});
afterAll(async () => {
  await Promise.allSettled([writer?.end(), reader?.end(), ownerPool?.end()]);
  await h?.close();
});

describe("readers without the clinic lock (0365)", () => {
  it("none of them takes it, and each is there once", async () => {
    const { rows } = await h.admin.query<{ f: string; n: number; locks: boolean }>(
      `select p.proname as f, count(*)::int as n, bool_or(p.prosrc ~ 'tenant_actor_lock|pg_advisory') as locks from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any($1) group by 1`, [READERS]);
    expect(rows.map((r) => r.f).sort()).toEqual([...READERS].sort());
    expect(rows.filter((r) => r.locks || r.n !== 1)).toEqual([]);
  });

  it("the cashier, the stock value and the follow-up list open while a writer of the clinic is at work", async () => {
    await writer.query("begin");
    try {
      await writer.query(`select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1, 0))`, [a.tenantId]);
      expect(await ask(fo, `select kasir_queue($1) as r`, [a.branch])).toMatchObject({ r: { open: [], recent: [] } });
      expect(await ask(owner, `select stock_branch_overview() as r`)).toHaveProperty("r");
      expect(await ask(owner, `select target_list(null, null) as r`)).toHaveProperty("r");
    } finally {
      await writer.query("rollback");
    }
  });

  it("another clinic's branch, another role and an ended membership are refused as before", async () => {
    expect(await ask(owner, `select kasir_queue($1)`, [other.branch])).toBe("P0002");
    expect(await ask({ ...owner, tenantId: other.tenantId }, `select kasir_queue(null)`)).toBe("42501");
    expect(await ask({ ...fo, role: "owner" }, `select kasir_queue(null)`)).toBe("42501");
    const gone = await person(a, "fo_cashier");
    expect(await ask(gone, `select kasir_queue($1) as r`, [a.branch])).toHaveProperty("r");
    await h.admin.query(`update memberships set effective_to = clock_timestamp() where id = $1`, [gone.membershipId]);
    expect(await ask(gone, `select kasir_queue($1)`, [a.branch])).toBe("42501");
  });
});

describe("the rule of the read policies keeps its answers (0364)", () => {
  const rule = `select stock_member_now($1) as member, kasir_readable($1, $2) as kasir, balance_readable($1) as balance, stock_readable($1, $2) as stock`;
  it("own clinic, another clinic, no clinic; owner and front office", async () => {
    expect(await ask(owner, rule, [a.tenantId, a.branch])).toEqual({ member: true, kasir: true, balance: true, stock: true });
    expect(await ask(fo, rule, [a.tenantId, a.branch])).toEqual({ member: true, kasir: true, balance: true, stock: false });
    expect(await ask(fo, rule, [a.tenantId, other.branch])).toEqual({ member: true, kasir: false, balance: true, stock: false });
    for (const p of [owner, fo])
      for (const t of [other.tenantId, null]) expect(await ask(p, rule, [t, a.branch])).toEqual({ member: false, kasir: false, balance: false, stock: false });
  });

  it("a membership that ends is seen by the next statement of the same session, kept plan or not", async () => {
    const p = await person(a, "owner");
    for (let i = 0; i < 7; i++) expect(await ask(p, rule, [a.tenantId, a.branch])).toMatchObject({ member: true, kasir: true });
    await h.admin.query(`update memberships set effective_to = clock_timestamp() where id = $1`, [p.membershipId]);
    expect(await ask(p, rule, [a.tenantId, a.branch])).toEqual({ member: false, kasir: false, balance: false, stock: false });
  });
});
