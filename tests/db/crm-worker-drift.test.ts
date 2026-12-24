// HYG-AUDIT-118 drift check: what 0193 (messaging) and 0194 (worker scans) may change. A database is migrated to the entry before 0193, then to
// 0193, then to 0194. 0193 re-creates exactly the listed functions with their volatility, definer flag, search_path and grants, and only widens
// four checks. 0194 adds one <scan>_tenant per worker scan whose body is the previous scan's body plus one tenant predicate (the reminder's
// enqueue handler, like automation_occur's, also raises what is not a refusal), keeps the old
// signatures, and adds the visits index. Every new granted function is an unbound-only definer with a pinned path.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rmSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_FOLDER, runMigrations } from "../../src/db/migrate";
import { migrationsUpTo } from "./migrations-up-to";
import { createHarness, type Harness } from "../rls/harness";

type Fn = { def: string; volatile: string; secdef: boolean; config: string | null; acl: string | null };
type Snap = { fns: Map<string, Fn>; policies: Map<string, string>; checks: Map<string, string>; triggers: Map<string, string> };
let h: Harness;
let s0: Snap; let s1: Snap; let s2: Snap;
let dirs: string[] = [];

async function capture(db: pg.ClientBase): Promise<Map<string, Fn>> {
  const r = await db.query<{ k: string; def: string; volatile: string; secdef: boolean; config: string[] | null; acl: string | null }>(
    `select p.oid::regprocedure::text as k, pg_get_functiondef(p.oid) as def, p.provolatile as volatile, p.prosecdef as secdef,
            p.proconfig as config, p.proacl::text as acl
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f'
        and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`,
  );
  return new Map(r.rows.map((x) => [x.k, { def: x.def, volatile: x.volatile, secdef: x.secdef, config: x.config?.join(";") ?? null, acl: x.acl }]));
}
async function policies(db: pg.ClientBase): Promise<Map<string, string>> {
  const r = await db.query<{ k: string; v: string }>(
    `select c.relname || '.' || p.polname as k, p.polcmd::text || ' ' || p.polroles::text || ' ' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') as v
       from pg_policy p join pg_class c on c.oid = p.polrelid`,
  );
  return new Map(r.rows.map((x) => [x.k, x.v]));
}
async function checks(db: pg.ClientBase): Promise<Map<string, string>> {
  const r = await db.query<{ k: string; v: string }>(
    `select c.relname || '.' || k.conname as k, pg_get_constraintdef(k.oid) as v from pg_constraint k join pg_class c on c.oid = k.conrelid
      join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'`,
  );
  return new Map(r.rows.map((x) => [x.k, x.v]));
}
async function triggers(db: pg.ClientBase): Promise<Map<string, string>> {
  const r = await db.query<{ k: string; v: string }>(
    `select c.relname || '.' || t.tgname as k, pg_get_triggerdef(t.oid) || ' ' || t.tgenabled::text as v from pg_trigger t join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and not t.tgisinternal`,
  );
  return new Map(r.rows.map((x) => [x.k, x.v]));
}

const snap = async (): Promise<Snap> => ({ fns: await capture(h.admin), policies: await policies(h.admin), checks: await checks(h.admin), triggers: await triggers(h.admin) });

beforeAll(async () => {
  const { entries } = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] };
  const at = entries.findIndex((e) => e.tag === "0193_messaging_recovery");
  expect(entries[at + 1].tag).toBe("0194_worker_scans_per_clinic");
  dirs = [migrationsUpTo(entries[at - 1].tag), migrationsUpTo(entries[at].tag), migrationsUpTo(entries[at + 1].tag)];
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  s0 = await snap();
  await runMigrations(url, { folder: dirs[1] });
  s1 = await snap();
  await runMigrations(url, { folder: dirs[2] });
  s2 = await snap();
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const body = (f: Fn) => f.def.slice(f.def.indexOf("$function$"));
const added = (a: Snap, b: Snap) => [...b.fns.keys()].filter((k) => !a.fns.has(k)).sort();
// the re-created functions, each with every attribute kept
function changed(a: Snap, b: Snap): string[] {
  const out: string[] = [];
  for (const [k, x] of a.fns) {
    const y = b.fns.get(k);
    expect(y, k).toBeDefined();
    if (y!.def !== x.def) out.push(k);
    expect({ k, volatile: y!.volatile, secdef: y!.secdef, config: y!.config, acl: y!.acl }).toEqual({ k, volatile: x.volatile, secdef: x.secdef, config: x.config, acl: x.acl });
  }
  return out.sort();
}
function newDefiners(b: Snap, keys: string[]) {
  for (const k of keys) {
    const f = b.fns.get(k)!;
    expect(f.secdef, k).toBe(true);
    expect(f.config, k).toMatch(/^search_path=pg_catalog, pg_temp(;lock_timeout=15s)?$/);
    expect(f.acl, k).toMatch(/clinic_app=X\//);
    expect(f.acl, k).not.toMatch(/clinic_(vendor|executor|operator)=X\/|[{,]=X\//);
    expect(f.def, k).toMatch(/app_tenant_id\(\) IS NOT NULL/);
  }
}
const SCANS: [string, string, string, string][] = [
  ["automation_scan", "timestamp with time zone", "WHERE tr.lifecycle_state IN", "WHERE tr.id = p_tenant AND tr.lifecycle_state IN"],
  ["credential_alert_scan", "date", "WHERE k.expires_on IS NOT NULL", "WHERE k.tenant_id = p_tenant AND k.expires_on IS NOT NULL"],
  ["followup_scan", "date", "WHERE tr.lifecycle_state IN", "WHERE tr.id = p_tenant AND tr.lifecycle_state IN"],
  ["instalment_reminder_scan", "date", "WHERE x.state = 'active' ORDER BY", "WHERE x.tenant_id = p_tenant AND x.state = 'active' ORDER BY"],
  ["logbook_due_scan", "date", "WHERE x.active", "WHERE x.tenant_id = p_tenant AND x.active"],
  ["package_expiry_scan", "date", "WHERE x.state = 'active'", "WHERE x.tenant_id = p_tenant AND x.state = 'active'"],
  ["reminder_scan", "timestamp with time zone", "WHERE a.state IN ('booked','confirmed')", "WHERE a.tenant_id = p_tenant AND a.state IN ('booked','confirmed')"],
];

describe("0193: the messaging definers", () => {
  it("re-creates exactly these, attributes kept; the new ones are unbound definers, the reader helper is granted to nobody", () => {
    expect(changed(s0, s1)).toEqual(["automation_log_list(text,text)", "campaign_workspace_list()", "inbox_send_queue(text,uuid,jsonb)", "inbox_send_record(uuid,text)",
      "meta_webhook_drop(jsonb)", "outbound_backlog(uuid)", "outbound_claim(timestamp with time zone)", "outbound_complete(uuid,text,text,timestamp with time zone)",
      "outbound_messages_guard()", "outbound_recipients_24h(uuid,uuid,timestamp with time zone)", "reminder_reply_handle(jsonb)", "vendor_console_integrations(text,text,uuid)", "vendor_health_whatsapp(uuid,timestamp with time zone)"]);
    const NEW = ["outbound_claim_tenant(uuid,timestamp with time zone,integer)", "outbound_claim_tenants(timestamp with time zone)",
      "outbound_complete_attempt(uuid,integer,text,text,timestamp with time zone)", "outbound_release(uuid,integer,text,timestamp with time zone)"];
    expect(added(s0, s1)).toEqual(["inbox_send_fail(uuid)", NEW[0], NEW[1], NEW[2], "outbound_effective_state(text,timestamp with time zone,text,timestamp with time zone)", NEW[3]]);
    newDefiners(s1, NEW);
    // the staff side's new definer: the actor (tenant, role) comes from the session, as in inbox_send_record
    const fail = s1.fns.get("inbox_send_fail(uuid)")!;
    expect([fail.secdef, fail.config]).toEqual([true, "search_path=pg_catalog, pg_temp"]);
    expect(fail.def).toMatch(/a record := public\.inbox_actor\(\)/);
    expect(fail.acl).toMatch(/clinic_app=X\//);
    expect(fail.acl).not.toMatch(/clinic_(vendor|executor|operator)=X\/|[{,]=X\//);
    expect(s1.fns.get("outbound_effective_state(text,timestamp with time zone,text,timestamp with time zone)")!.acl).not.toMatch(/clinic_|[{,]=X\//);
  });
  it("the small changes are exactly these", () => {
    const only = (k: string, from: string, to: string) => {
      const b = body(s0.fns.get(k)!);
      expect(b.split(from), k).toHaveLength(2);
      expect(body(s1.fns.get(k)!), k).toBe(b.replace(from, () => to));
    };
    for (const k of ["outbound_complete(uuid,text,text,timestamp with time zone)", "inbox_send_record(uuid,text)"]) only(k, "[A-Za-z0-9_.:=-]", "[A-Za-z0-9_.:=+/-]");
    only("outbound_recipients_24h(uuid,uuid,timestamp with time zone)", "m.kind = 'template' AND", "m.kind = 'template' AND NOT (m.status = 'failed' AND m.provider_message_id IS NULL) AND");
    only("outbound_messages_guard()", "('sending','failed')", "('sending','failed'), ('sending','queued')");
    only("meta_webhook_drop(jsonb)", "('rejected_signature','dropped_unknown_route')", "('rejected_signature','dropped_unknown_route','refused_event')");
  });
  it("the vendor's and the clinic's readers keep every line but the ones that count the sends without an answer", () => {
    const lines = (f: Fn) => body(f).split("\n");
    const lost = (k: string) => { const b = new Set(lines(s1.fns.get(k)!)); return lines(s0.fns.get(k)!).filter((l) => !b.has(l)); };
    const lostV = lost("vendor_console_integrations(text,text,uuid)");
    expect(lostV).toHaveLength(3); // failed24h (one line), codes (two lines)
    for (const l of lostV) expect(l).toMatch(/o\.state = 'failed'|_vendor_closed_codes\(array_agg\(coalesce\(o\.error_code/);
    const lostH = lost("vendor_health_whatsapp(uuid,timestamp with time zone)");
    expect(lostH.map((l) => /'(failed_1h|failed_24h|codes)'|AS due\) d$/.exec(l)?.[0])).toEqual(["'failed_1h'", "'failed_24h'", "'codes'", "AS due) d"]);
    expect(lost("outbound_backlog(uuid)")).toEqual([]);
  });
  it("no policy or trigger changed; four checks changed", () => {
    expect(s1.policies).toEqual(s0.policies);
    expect(s1.triggers).toEqual(s0.triggers);
    expect([...s1.checks.keys()].sort()).toEqual([...s0.checks.keys()].sort());
    expect([...s0.checks.keys()].filter((k) => s1.checks.get(k) !== s0.checks.get(k)).sort())
      .toEqual(["appointment_reminders.appointment_reminders_check", "messages.messages_check", "meta_webhook_receipts.meta_webhook_receipts_check", "outbound_messages.outbound_messages_check"]);
  });
});

// 0194: WHEN SQLSTATE '55000' matches its whole class, so a lock limit (55P03) read as a refusal
const HANDLER = "EXCEPTION WHEN SQLSTATE '55000' OR SQLSTATE 'P0002' OR SQLSTATE '22023' THEN\n";
const raising = (b: string) => {
  expect(b.split(HANDLER)).toHaveLength(2);
  return b.replace(new RegExp(`( *)${HANDLER}`), (m, pad: string) => `${m}${pad}  -- '55000' also matches its class: a lock that was not free within the limit (55P03) is the scan's error, never a refusal
${pad}  IF SQLSTATE NOT IN ('55000','P0002','22023') THEN RAISE; END IF;\n`);
};
const OCCUR = "automation_occur(uuid,uuid,text,text,uuid,uuid,integer,date,integer,date,text,text,text,uuid,uuid,timestamp with time zone)";
describe("0194: the worker scans per clinic", () => {
  it("each <scan>_tenant is the previous scan's body with one tenant predicate and a lock limit", () => {
    for (const [name, arg, from, to] of SCANS) {
      const b = body(s1.fns.get(`${name}(${arg})`)!);
      const f = s2.fns.get(`${name}_tenant(uuid,${arg})`)!;
      expect(b.split(from), name).toHaveLength(2);
      const next = b.replace(from, () => to);
      expect(body(f), name).toBe(name === "reminder_scan" ? raising(next) : next);
      expect(f.config, name).toBe("search_path=pg_catalog, pg_temp;lock_timeout=15s");
    }
  });
  it("automation_occur gains the same line only", () => {
    expect(body(s2.fns.get(OCCUR)!)).toBe(raising(body(s1.fns.get(OCCUR)!)));
  });
  it("only the seven scans and automation_occur are re-created (attributes kept), no check, policy or trigger changes, and visits gain the patient index", async () => {
    expect(changed(s1, s2)).toEqual([OCCUR, ...SCANS.map(([n, a]) => `${n}(${a})`)].sort());
    const NEW = [...SCANS.map(([n, a]) => `${n}_tenant(uuid,${a})`), "worker_scan_tenants(boolean)"].sort();
    expect(added(s1, s2)).toEqual(NEW);
    newDefiners(s2, NEW);
    expect([s2.checks, s2.policies, s2.triggers]).toEqual([s1.checks, s1.policies, s1.triggers]);
    expect((await h.admin.query(`select indexdef from pg_indexes where indexname = 'visits_patient_idx'`)).rows)
      .toEqual([{ indexdef: "CREATE INDEX visits_patient_idx ON public.visits USING btree (tenant_id, patient_id, checked_in_at)" }]);
  });
});
