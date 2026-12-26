// T-099 drift check: migration 0114 adds waitlist_entries with its RLS predicate, guard, commands, reader, one notification type and one
// trigger on an existing table (appointments_waitlist_offer on appointments). It re-creates no existing function and changes no existing
// policy, trigger or check. A database is migrated to exactly 0113, then to exactly 0114.
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { migrationsUpTo } from "./migrations-up-to";
import { createHarness, type Harness } from "../rls/harness";
import { capture, checks, type Fn, policies, triggers } from "./catalog";

let h: Harness;
let before: Map<string, Fn>;
let after: Map<string, Fn>;
let policiesBefore: Map<string, string>;
let policiesAfter: Map<string, string>;
let checksBefore: Map<string, string>;
let checksAfter: Map<string, string>;
let triggersBefore: Map<string, string>;
let triggersAfter: Map<string, string>;
let dirs: string[] = [];

beforeAll(async () => {
  const toBefore = migrationsUpTo("0113_surveys");
  const toAfter = migrationsUpTo("0114_waitlist");
  dirs = [toBefore, toAfter];
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: toBefore }); } });
  before = await capture(h.admin);
  policiesBefore = await policies(h.admin);
  checksBefore = await checks(h.admin);
  triggersBefore = await triggers(h.admin);
  await runMigrations(url, { folder: toAfter });
  after = await capture(h.admin);
  policiesAfter = await policies(h.admin);
  checksAfter = await checks(h.admin);
  triggersAfter = await triggers(h.admin);
}, 300_000);

afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const GRANTED = ["waitlist_add(text,jsonb)", "waitlist_entries_readable(uuid,uuid)", "waitlist_entry_authorized(uuid)", "waitlist_list(uuid,uuid)",
  "waitlist_offer_outcome(uuid,uuid,uuid)", "waitlist_remove(uuid)"];
const DEFINERS = ["waitlist_add(text,jsonb)", "waitlist_entry_authorized(uuid)", "waitlist_list(uuid,uuid)", "waitlist_offer_outcome(uuid,uuid,uuid)",
  "waitlist_remove(uuid)"];

describe("T-099: the waitlist migration only adds", () => {
  it("no existing function re-created, dropped or re-attributed", () => {
    const changed: string[] = [];
    for (const [k, a] of after) {
      const b = before.get(k);
      if (!b) continue;
      if (b.def !== a.def) changed.push(k);
      expect({ k, volatile: a.volatile, secdef: a.secdef, config: a.config, acl: a.acl }).toEqual({ k, volatile: b.volatile, secdef: b.secdef, config: b.config, acl: b.acl });
    }
    expect(changed).toEqual([]);
    expect([...before.keys()].filter((x) => !after.has(x))).toEqual([]);
  });

  it("the granted functions are the commands, the reader and the RLS predicate; definers pin the path; the trigger and helpers are not granted", () => {
    const added = [...after.keys()].filter((k) => !before.has(k)).sort();
    const granted = added.filter((k) => /clinic_app=X\//.test(after.get(k)!.acl ?? "")).sort();
    expect(granted).toEqual(GRANTED);
    for (const k of added) expect(after.get(k)!.acl ?? "", k).not.toMatch(/clinic_(vendor|executor|operator)=X\//);
    for (const k of DEFINERS) {
      expect(after.get(k)!.secdef, k).toBe(true);
      expect(after.get(k)!.config, k).toBe("search_path=pg_catalog, pg_temp");
    }
    expect(added.filter((k) => after.get(k)!.secdef).sort()).toEqual(DEFINERS);
    // the offer trigger runs with the invoker's rights (appointments change only inside definers or as the owner, as 0108)
    expect(after.get("appointments_waitlist_offer()")!.secdef).toBe(false);
  });

  it("no existing policy, trigger or check changed; the only new trigger on an existing table is appointments_waitlist_offer", () => {
    for (const [k, v] of policiesBefore) expect(policiesAfter.get(k), k).toBe(v);
    for (const [k, v] of triggersBefore) expect(triggersAfter.get(k), k).toBe(v);
    expect([...triggersAfter.keys()].filter((k) => !triggersBefore.has(k) && !/^waitlist_entries\./.test(k))).toEqual(["appointments.appointments_waitlist_offer"]);
    expect(triggersAfter.get("appointments.appointments_waitlist_offer")).toMatch(/AFTER UPDATE OF state ON public\.appointments FOR EACH ROW .* A$/);
    expect([...checksBefore.keys()].filter((k) => checksAfter.get(k) !== checksBefore.get(k))).toEqual([]);
    expect([...checksAfter.keys()].filter((k) => !checksBefore.has(k) && !/^waitlist_entries\./.test(k))).toEqual([]);
  });
});
