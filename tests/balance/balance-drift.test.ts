// T-075 drift check: the balance migration (0090) adds its tables, triggers and functions and re-creates exactly the
// declared Kasir functions — payments_guard (a balance payment has a patient, never simulated), kasir_receipt_body
// ("Saldo"), kasir_record_payment (a balance tender writes its use entry), payment_receive (the balance tender) and
// kasir_invoice_get (the balance offered, patient_balance) — each with its signature and attributes. A database is
// migrated to exactly 0089, then to exactly 0090 and compared: every other function stays byte-identical (sha-256 of
// both versions of the changed ones in balance-drift.expected.json); the added functions are the declared ones,
// granted to clinic_app only where the app calls them; no existing policy or constraint changed; the new triggers are
// enabled always.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { migrationsUpTo } from "../db/migrations-up-to";
import { createHarness, type Harness } from "../rls/harness";
import { capture, checks, type Fn, policies, sha } from "../db/catalog";

let h: Harness;
let before: Map<string, Fn>;
let after: Map<string, Fn>;
let policiesBefore: Map<string, string>;
let policiesAfter: Map<string, string>;
let checksBefore: Map<string, string>;
let checksAfter: Map<string, string>;
let dirs: string[] = [];

beforeAll(async () => {
  const toBefore = migrationsUpTo("0089_additions");
  const toAfter = migrationsUpTo("0090_balance");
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

const CHANGED = [
  "kasir_invoice_get(uuid)", "kasir_receipt_body(invoices,text,timestamp with time zone,jsonb)",
  "kasir_record_payment(invoices,text,jsonb,jsonb,uuid,text,timestamp with time zone)", "payment_receive(text,uuid,jsonb)", "payments_guard()",
];

describe("T-075: the balance migration re-creates only the declared Kasir functions", () => {
  it("no function dropped; the changed ones are exactly the declared set, from their reviewed 0087 to their reviewed 0088 definitions, attributes kept", () => {
    const changed: string[] = [];
    for (const [k, a] of after) {
      const b = before.get(k);
      if (!b) continue;
      if (b.def !== a.def) changed.push(k);
      expect({ k, volatile: a.volatile, secdef: a.secdef, config: a.config, acl: a.acl }).toEqual({ k, volatile: b.volatile, secdef: b.secdef, config: b.config, acl: b.acl });
    }
    expect(changed.sort()).toEqual(CHANGED);
    const file = join(import.meta.dirname, "balance-drift.expected.json");
    if (process.env.T075_WRITE_EXPECTED) {
      writeFileSync(file, JSON.stringify({ before: Object.fromEntries(CHANGED.map((k) => [k, sha(before.get(k)!.def)])),
        after: Object.fromEntries(CHANGED.map((k) => [k, sha(after.get(k)!.def)])) }, null, 2) + "\n");
    }
    const expected = JSON.parse(readFileSync(file, "utf8")) as { before: Record<string, string>; after: Record<string, string> };
    for (const k of CHANGED) {
      expect(sha(before.get(k)!.def), `${k} before`).toBe(expected.before[k]);
      expect(sha(after.get(k)!.def), `${k} after`).toBe(expected.after[k]);
    }
    expect(after.get("kasir_record_payment(invoices,text,jsonb,jsonb,uuid,text,timestamp with time zone)")!.def).toContain("balance_post(");
    expect([...before.keys()].filter((x) => !after.has(x))).toEqual([]);
  });

  it("the added functions are the balance ones; only the reader and the read predicate are granted to clinic_app", () => {
    const added = [...after.keys()].filter((k) => !before.has(k)).sort();
    const app = ["balance_get(uuid)", "balance_readable(uuid)"];
    const internal = [
      "balance_of(uuid,uuid)", "balance_accounts_guard()", "balance_entries_guard()", "balance_entries_apply()",
      "patient_merges_balance_guard()", "balance_post(uuid,uuid,uuid,text,bigint,jsonb,text,uuid,text)",
    ];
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
    const t = (await h.admin.query(`select tgname, tgenabled from pg_trigger where tgname in ('balance_accounts_guard','balance_entries_guard','balance_entries_apply',
      'patient_merges_balance_guard','balance_accounts_no_truncate','balance_entries_no_truncate') order by tgname`)).rows;
    expect(t).toHaveLength(6);
    expect(t.every((x) => x.tgenabled === "A")).toBe(true);
  });
});
