// T-093 drift check: migration 0108 adds followups with its own helpers, guard, scan, writer and readers, and one trigger on an existing
// table (appointments_followup_no_show, AFTER UPDATE OF state, SECURITY INVOKER — appointment_no_show is not re-created). It re-creates no
// existing function, changes no existing policy, check or trigger, and appointments gain exactly that trigger. A database is migrated to
// exactly 0107, then to exactly 0108.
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
  const toBefore = migrationsUpTo("0107_leads");
  const toAfter = migrationsUpTo("0108_followups");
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

const GRANTED = ["followup_get(uuid)", "followup_list(text,text,text)", "followup_scan(date)", "followup_update(uuid,jsonb)",
  "followups_readable(uuid,uuid,text,text,uuid)"];
const DEFINERS = ["followup_get(uuid)", "followup_list(text,text,text)", "followup_scan(date)", "followup_update(uuid,jsonb)"];

describe("T-093: the follow-ups migration only adds", () => {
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

  it("the granted functions are exactly the writers, readers and RLS predicates; definers pin the path; the helpers are not granted", () => {
    const added = [...after.keys()].filter((k) => !before.has(k)).sort();
    const granted = added.filter((k) => /clinic_app=X\//.test(after.get(k)!.acl ?? "")).sort();
    expect(granted).toEqual(GRANTED);
    for (const k of added) expect(after.get(k)!.acl ?? "", k).not.toMatch(/clinic_(vendor|executor|operator)=X\//);
    for (const k of DEFINERS) {
      expect(after.get(k)!.secdef, k).toBe(true);
      expect(after.get(k)!.config, k).toBe("search_path=pg_catalog, pg_temp");
    }
    expect(added.filter((k) => after.get(k)!.secdef).sort()).toEqual(DEFINERS);
    expect(after.get("appointments_followup_no_show()")!.secdef).toBe(false);
  });

  it("no existing policy, check or trigger changed; appointments gain only appointments_followup_no_show", () => {
    for (const [k, v] of policiesBefore) expect(policiesAfter.get(k), k).toBe(v);
    expect([...checksBefore.keys()].filter((k) => checksAfter.get(k) !== checksBefore.get(k))).toEqual([]);
    expect([...checksAfter.keys()].filter((k) => !checksBefore.has(k) && !/^followups\./.test(k))).toEqual([]);
    for (const [k, v] of triggersBefore) expect(triggersAfter.get(k), k).toBe(v);
    const addedTriggers = [...triggersAfter.keys()].filter((k) => !triggersBefore.has(k)).sort();
    expect(addedTriggers.filter((k) => !/^followups\./.test(k))).toEqual(["appointments.appointments_followup_no_show"]);
    expect(triggersAfter.get("appointments.appointments_followup_no_show")).toMatch(/AFTER UPDATE OF state ON public\.appointments FOR EACH ROW .* A$/);
  });
});
