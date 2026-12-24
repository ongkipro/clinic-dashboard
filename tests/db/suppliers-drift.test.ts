// T-066 drift check (plan finding 4): the suppliers migration (0083) adds its tables, triggers and functions and
// re-creates nothing. A database is migrated to exactly 0082, every public function, policy and constraint captured,
// then to exactly 0083 and compared: every existing function is byte-identical with its attributes; the added functions
// are the declared ones, granted to clinic_app only where the app calls them; no existing policy or constraint
// changed or dropped; the new triggers are enabled always.
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { migrationsUpTo } from "./migrations-up-to";
import { createHarness, type Harness } from "../rls/harness";
import { capture, checks, type Fn, policies } from "./catalog";

let h: Harness;
let before: Map<string, Fn>;
let after: Map<string, Fn>;
let policiesBefore: Map<string, string>;
let policiesAfter: Map<string, string>;
let checksBefore: Map<string, string>;
let checksAfter: Map<string, string>;
let dirs: string[] = [];

beforeAll(async () => {
  const toBefore = migrationsUpTo("0082_pharmacy");
  const toAfter = migrationsUpTo("0083_suppliers");
  dirs = [toBefore, toAfter];
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: toBefore }); } });
  before = await capture(h.admin);
  policiesBefore = await policies(h.admin);
  checksBefore = await checks(h.admin);
  await runMigrations(url, { folder: toAfter });
  after = await capture(h.admin);
  policiesAfter = await policies(h.admin);
  checksAfter = await checks(h.admin);
}, 300_000);

afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("T-066: the suppliers migration re-creates nothing", () => {
  it("every existing function is byte-identical with its attributes; none dropped", () => {
    for (const [k, b] of before) {
      const a = after.get(k);
      expect(a, k).toBeDefined();
      expect({ k, ...a }).toEqual({ k, ...b });
    }
  });

  it("the added functions are the supplier ones; only the writers and readers are granted to clinic_app", () => {
    const added = [...after.keys()].filter((k) => !before.has(k)).sort();
    const app = ["supplier_save(uuid,jsonb)", "supplier_receive(text,uuid,jsonb)", "supplier_return_record(text,uuid,jsonb)", "supplier_list()", "supplier_get(uuid)",
      "supplier_return_list(uuid)", "supplier_batches(uuid,uuid)"];
    const internal = ["supplier_batch_open(uuid,uuid,uuid,uuid)", "supplier_depot_sealed(uuid,uuid,uuid)", "supplier_receive_into(uuid,uuid,text,uuid,uuid,jsonb,text,uuid,text)",
      "suppliers_guard()", "supplier_receipts_guard()", "supplier_returns_guard()", "supplier_credit_expectations_guard()", "supplier_return_json(supplier_returns)"];
    expect(added).toEqual([...app, ...internal].sort());
    for (const k of added) {
      const acl = after.get(k)!.acl ?? "";
      expect(after.get(k)!.acl, k).not.toBeNull();
      if (app.includes(k)) expect(acl, k).toMatch(/clinic_app=X\//);
      else expect(acl, k).not.toMatch(/clinic_(app|vendor|executor|operator)=X\//);
      expect(acl, k).not.toMatch(/[{,]=X\//);
    }
  });

  it("no existing policy or constraint changed or dropped", () => {
    for (const [k, v] of policiesBefore) expect(policiesAfter.get(k), k).toBe(v);
    for (const [k, v] of checksBefore) expect(checksAfter.get(k), k).toBe(v);
  });

  it("the new triggers are enabled always", async () => {
    const t = (await h.admin.query(`select tgname, tgenabled from pg_trigger where tgname in ('suppliers_guard','supplier_receipts_guard','supplier_returns_guard',
      'supplier_credit_expectations_guard') order by tgname`)).rows;
    expect(t).toHaveLength(4);
    expect(t.every((x) => x.tgenabled === "A")).toBe(true);
  });
});
