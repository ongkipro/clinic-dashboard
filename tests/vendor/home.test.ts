// Beranda, bell and menu counts of the console (drizzle/0401: vendor_console_home, vendor_console_shell; VENDOR-PLAN 1 and 2).
// - every matter reaches the roles that open its page, and nobody else; who asked waits, he never sees a button to approve it himself
// - each kind has words, a page the role may open and a button
// - no amount, no written reason, no patient, no person of a clinic (TEN-16, TEN-17); a clinic session and a person who left are refused
// Synthetic data only.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { search, type Found } from "../../src/app/vendor/_lib/search";
import { mayOpen, navFor, VENDOR_ROLES } from "../../src/app/vendor/_lib/shell";
import { type Home, readAround, readHome } from "../../src/modules/vendor/home/home";
import { bellLines, inOrder, MATTER, matterView, pageCount } from "../../src/modules/vendor/home/labels";
import { bootstrapVendor, createVendorStaff, type VendorCaller } from "../../src/modules/vendor/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";

const IP = "203.0.113.71";
let h: Harness;
let owner: pg.Pool, consoleDb: pg.Pool;
let n = 0;
type Who = { acc: string; tok: string; id: string };
let po: Who, po2: Who, onb: Who, sup: Who, fin: Who, aud: Who;
const callerOf = (accountId: string): VendorCaller => ({ accountId, ip: IP, mfaAt: new Date() });
async function account(totp = true) {
  return (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, $2) returning id`, [`vh${++n}@vendor-sintetis.test`, totp])).rows[0].id as string;
}
async function session(acc: string, surface = "vendor", ago = "0 minutes") {
  const tok = `vh${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', $3, now() - $4::interval)`, [acc, tok, surface, ago]);
  return tok;
}
// Rows written directly, guards and foreign keys off for this statement only.
async function raw(sql: string, params: unknown[]) {
  const c = h.admin;
  try {
    await c.query("begin");
    await c.query("set local session_replication_role = replica");
    const always = (await c.query<{ rel: string; tg: string }>(`select tgrelid::regclass::text rel, tgname tg from pg_trigger where tgenabled = 'A' and not tgisinternal and tgrelid = to_regclass($1)`, [/(?:into|update) (\w+)/.exec(sql)![1]])).rows;
    for (const t of always) await c.query(`alter table ${t.rel} disable trigger ${t.tg}`);
    await c.query(sql, params);
    for (const t of always) await c.query(`alter table ${t.rel} enable always trigger ${t.tg}`);
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  }
}
// One row with only what the test says; every other required column gets any value (the table's own checks are dropped in this database).
async function plant(table: string, given: Record<string, string>, params: unknown[]) {
  await h.admin.query(`do $$ declare r record; begin for r in select conname from pg_constraint where conrelid = 'public.${table}'::regclass and contype = 'c' loop execute format('alter table public.${table} drop constraint %I', r.conname); end loop; end $$`);
  const cols = (await h.admin.query<{ c: string; t: string }>(`select column_name c, data_type t from information_schema.columns where table_schema = 'public' and table_name = $1 and is_nullable = 'NO' and column_default is null and is_generated = 'NEVER' and is_identity = 'NO'`, [table])).rows;
  const any = (t: string) => (t === "uuid" ? "gen_random_uuid()" : t.startsWith("timestamp") || t === "date" ? "now()" : /int|numeric/.test(t) ? "1" : t === "boolean" ? "true" : t === "jsonb" ? "'{}'" : t === "bytea" ? "'\\x00'" : t === "ARRAY" ? "'{}'" : "'x'");
  const all = { ...Object.fromEntries(cols.map((x) => [x.c, any(x.t)])), ...given };
  await raw(`insert into ${table} (${Object.keys(all).join(", ")}) values (${Object.values(all).join(", ")})`, params);
}
async function clinic(name: string, state = "live", codes = ["PST"]): Promise<string> {
  const id = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [id, name]);
  for (const c of codes) await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, 'Cabang', 'Asia/Jakarta')`, [id, c]);
  return id;
}
async function home(w: Who): Promise<Home> {
  const r = await readHome(consoleDb, { token: w.tok, ip: IP });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
}
async function around(w: Who) {
  const r = await readAround(consoleDb, { token: w.tok, ip: IP });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
}
const has = async (w: Who, kind: string, tenant?: string) => (await home(w)).queue.find((m) => m.kind === kind && (!tenant || m.tenant_id === tenant));
const all = () => [["po", po], ["po2", po2], ["onb", onb], ["sup", sup], ["fin", fin], ["aud", aud]] as const;
/** Who sees the matter: "act" with a button, "wait" without one, "-" not at all. */
async function seen(kind: string, tenant?: string) {
  const out: Record<string, string> = {};
  for (const [k, w] of all()) {
    const m = await has(w, kind, tenant);
    out[k] = m ? (m.waits ? "wait" : "act") : "-";
  }
  return out;
}
const day = (o: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + o * 86_400_000));

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  consoleDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 4 }, VENDOR_GROUP_ROLE);
  const c = await owner.connect();
  try {
    const PO = await account();
    await bootstrapVendor(c, PO, "Pemilik Platform Satu", "203.0.113.0/24", "Kantor KlinikMu");
    const idOf = async (acc: string) => (await h.admin.query(`select id from vendor_staff where account_id = $1`, [acc])).rows[0].id as string;
    const make = async (name: string, roles: string[]): Promise<Who> => {
      const acc = await account();
      await createVendorStaff(c, callerOf(PO), acc, name, roles as never);
      return { acc, tok: await session(acc), id: await idOf(acc) };
    };
    po = { acc: PO, tok: await session(PO), id: await idOf(PO) };
    po2 = await make("Pemilik Platform Dua", ["platform_owner"]);
    onb = await make("Staf Penyiapan", ["onboarding"]);
    sup = await make("Staf Dukungan", ["support"]);
    fin = await make("Staf Keuangan", ["vendor_finance"]);
    aud = await make("Auditor", ["vendor_auditor"]);
  } finally {
    c.release();
  }
}, 300_000);
afterAll(async () => {
  await consoleDb?.end();
  await owner?.end();
  await h?.close();
});

// Our own server in order: the worker gave a sign now, the last backup is an hour old.
const serverFine = async () => {
  await plant("ops_worker_heartbeats", { worker_id: "gen_random_uuid()::text", beat_at: "now()" }, []);
  await plant("ops_backup_runs", { finished_at: "now() - interval '1 hour'" }, []);
};
const wentLive = async (t: string, days: number) =>
  raw(`insert into tenant_lifecycle_events (tenant_id, from_state, to_state, reason, actor_kind, actor, at) values ($1, 'onboarding', 'live', 'uji', 'service', 'home.fixture', now() - make_interval(days => $2))`, [t, days]);
const note = (t: string, days: number) => plant("vendor_clinic_notes", { tenant_id: "$1", at: "now() - make_interval(days => $2)", command_key: "gen_random_uuid()::text" }, [t, days]);

describe("what waits, and for whom", () => {
  it("console-17: a worker or backup never seen, or late, is a red matter for Pemilik Platform and Dukungan, until it is there again", async () => {
    const watch = async () => (await home(sup)).queue.filter((m) => m.kind === "server_watch").map((m) => [m.detail, m.since === null]).sort();
    expect(await watch()).toEqual([["backup", true], ["worker", true]]);
    expect(await seen("server_watch")).toEqual({ po: "act", po2: "act", onb: "-", sup: "act", fin: "-", aud: "-" });
    await plant("ops_worker_heartbeats", { beat_at: "now() - interval '6 minutes'" }, []);
    await plant("ops_backup_runs", { finished_at: "now() - interval '27 hours'" }, []);
    expect(await watch()).toEqual([["backup", false], ["worker", false]]);
    await serverFine();
    expect(await watch()).toEqual([]);
  });

  it("nothing waits for the four other roles in an empty console; blocks follow the pages a role opens", async () => {
    const blocks: Record<string, string[]> = {};
    for (const [k, w] of all()) {
      const r = await home(w);
      blocks[k] = (["preparing", "trouble", "bills", "sessions", "actions"] as const).filter((b) => r[b] !== null);
      if (k !== "po" && k !== "po2") expect(r.queue, k).toEqual([]);
    }
    expect(blocks).toEqual({
      po: ["preparing", "trouble", "bills", "sessions", "actions"], po2: ["preparing", "trouble", "bills", "sessions", "actions"],
      onb: ["preparing", "sessions"], sup: ["trouble", "sessions"], fin: ["bills"], aud: ["bills", "sessions", "actions"],
    });
    expect(await seen("profile")).toEqual({ po: "act", po2: "act", onb: "-", sup: "-", fin: "-", aud: "-" });
    expect(await seen("bank_account_missing")).toEqual({ po: "-", po2: "-", onb: "-", sup: "-", fin: "-", aud: "-" });
  });

  it("an approval: the other Pemilik Platform acts, who asked waits", async () => {
    const t = await clinic("PT Tunggu Satu");
    await plant("vendor_requests", { tenant_id: "$1", kind: "'suspension'", state: "'pending'", requested_by: "$2", requested_at: "now() - interval '2 days'", reason: "'ALASAN-RAHASIA'" }, [t, po.id]);
    expect(await seen("lifecycle", t)).toEqual({ po: "wait", po2: "act", onb: "-", sup: "-", fin: "-", aud: "-" });
    const u = await clinic("PT Tunggu Dua");
    await plant("vendor_requests", { tenant_id: "$1", kind: "'server_fee_change'", state: "'pending'", requested_by: "$2", requested_at: "now()", reason: "'ALASAN-RAHASIA'" }, [u, fin.id]);
    expect(await seen("billing_request", u)).toEqual({ po: "act", po2: "act", onb: "-", sup: "-", fin: "wait", aud: "-" });
    expect(matterView((await has(po2, "lifecycle", t))!, new Date())).toMatchObject({ title: "Penangguhan menunggu persetujuan", sub: "PT Tunggu Satu · 2 hari lalu", href: `/vendor/tenant/${t}`, act: "Periksa", waits: null });
    expect([matterView((await has(po, "lifecycle", t))!, new Date(), true).waits, matterView((await has(fin, "billing_request", u))!, new Date()).waits]).toEqual(["Menunggu Pemilik Platform lain", "Menunggu Pemilik Platform"]);
    expect(JSON.stringify(await home(po2))).not.toContain("ALASAN-RAHASIA");
  });

  it("an approved change that could not be applied, a closure too, calls the Pemilik Platform and who asked", async () => {
    for (const [name, kind] of [["PT Macet Satu", "suspension"], ["PT Macet Dua", "closure"]]) {
      const t = await clinic(name, kind === "closure" ? "exit" : "live");
      await plant("vendor_requests", { tenant_id: "$1", kind: "$2", state: "'approved'", requested_by: "$3", requested_at: "now() - interval '33 days'", decided_at: "now() - interval '31 days'" }, [t, kind, po.id]);
      expect(await seen("lifecycle_stuck", t), kind).toEqual({ po: "act", po2: "act", onb: "-", sup: "-", fin: "-", aud: "-" });
      // The clinic moved on through another request: the old approval is no matter any more.
      await plant("tenant_lifecycle_events", { tenant_id: "$1", from_state: "'live'", to_state: "'exit'", at: "now()" }, [t]);
      expect(await seen("lifecycle_stuck", t), kind).toMatchObject({ po: "-", po2: "-" });
    }
  });

  it("bills: overdue for Keuangan and Pemilik Platform, near ones listed with their days, no amount anywhere", async () => {
    const t = await clinic("PT Tagih Satu");
    const bill = (due: number, no: string) => plant("vendor_invoices", { tenant_id: "$1", number: "$2", state: "'issued'", due_date: "$3::date", total_rupiah: "7654321", amount_rupiah: "7654321", period: "$2", service_from: "now()", service_to: "now()", issue_date: "now()" }, [t, no, day(due)]);
    for (const [d, no] of [[-3, "VND-1"], [0, "VND-2"], [14, "VND-3"], [15, "VND-4"]] as const) await bill(d, no);
    expect(await seen("bill_overdue", t)).toEqual({ po: "act", po2: "act", onb: "-", sup: "-", fin: "act", aud: "-" });
    const r = await home(fin);
    expect(r.queue.find((m) => m.kind === "bill_overdue")).toMatchObject({ n: 1, due: day(-3) });
    expect(r.bills!.map((b) => [b.number, b.days])).toEqual([["VND-1", -3], ["VND-2", 0], ["VND-3", 14]]);
    expect(JSON.stringify(r)).not.toContain("7654321");
  });

  it("a bill paid but for the PPh 23 part that waits for its slip is not due; it is again once that part lapsed", async () => {
    const t = await clinic("PT Potong Satu");
    await plant("vendor_invoices", { tenant_id: "$1", number: "'VND-P1'", state: "'issued'", due_date: "$2::date", total_rupiah: "1000000", period: "'2026-01'" }, [t, day(-2)]);
    const inv = (await h.admin.query(`select id from vendor_invoices where number = 'VND-P1'`)).rows[0].id as string;
    await plant("vendor_withholdings", { tenant_id: "$1", invoice_id: "$2", state: "'active'", rate_bp: "200", amount_rupiah: "20000", chosen_at: "now()" }, [t, inv]);
    expect(await seen("bill_overdue", t)).toMatchObject({ po: "act", fin: "act" });
    await plant("vendor_credit_allocations", { tenant_id: "$1", invoice_id: "$2", amount_rupiah: "980000", created_at: "now()" }, [t, inv]);
    const open = async () => [(await has(fin, "bill_overdue", t)) !== undefined, (await home(fin)).bills!.some((b) => b.number === "VND-P1")];
    expect(await open()).toEqual([false, false]);
    const payment = async () => (await consoleDb.query<{ r: { rows: { id: string; payment: string }[] } }>(`select vendor_console_tenants($1, $2) as r`, [fin.tok, IP])).rows[0].r.rows.find((r) => r.id === t)!.payment;
    expect(await payment()).toBe("slip");
    await raw(`update vendor_credit_allocations set created_at = now() - interval '100 days' where invoice_id = $1`, [inv]);
    expect(await open()).toEqual([true, true]);
    expect(await payment()).toBe("overdue");
  });

  it("new demo requests count one by one, without a name or a number of the applicant", async () => {
    for (const x of ["Rahasia Satu", "Rahasia Dua"]) await plant("site_demo_applications", { state: "'baru'", contact_name: "$1", created_at: "now() - interval '5 hours'", state_changed_at: "now() - interval '5 hours'" }, [x]);
    expect(await seen("demo_new")).toEqual({ po: "act", po2: "act", onb: "act", sup: "-", fin: "-", aud: "-" });
    const m = (await has(onb, "demo_new"))!;
    expect(matterView(m, new Date())).toMatchObject({ title: "2 pengajuan demo baru", sub: "Paling lama 5 jam lalu", act: "Hubungi" });
    const a = await around(onb);
    expect(a.todo.demo_new).toBe(2);
    expect(pageCount(a.todo, "/vendor/pengajuan-demo")).toBe(2);
    expect(JSON.stringify([await home(onb), a])).not.toContain("Rahasia");
  });

  it("a clinic in preparation: stage and still time for Pemilik Platform and Penyiapan only", async () => {
    const t = await clinic("PT Siap Satu", "onboarding");
    expect(await seen("prep_still")).toMatchObject({ po: "-", onb: "-" });
    await raw(`update tenants_registry set created_at = now() - interval '9 days' where id = $1`, [t]);
    for (const x of ["evidence_items", "onboarding_checklist_items"]) await raw(`update ${x} set updated_at = now() - interval '9 days' where tenant_id = $1`, [t]);
    expect(await seen("prep_still")).toEqual({ po: "act", po2: "act", onb: "act", sup: "-", fin: "-", aud: "-" });
    const p = (await home(onb)).preparing!.find((x) => x.id === t)!;
    expect(p).toMatchObject({ name: "PT Siap Satu", state: "onboarding" });
    expect(p.stage.step).toBeTruthy();
  });

  it("trouble names the clinic and the reason, never the clinic beside it", async () => {
    const [a, b] = [await clinic("PT Ganggu Satu"), await clinic("PT Ganggu Dua")];
    await h.admin.query(`insert into payment_webhook_events (tenant_id, provider, provider_account, environment, provider_event_id, order_ref, signature_ok, timestamp_ok, outcome, body_sha256, received_at)
      values ($1, 'mock', 'acct-1', 'local', 'evt-vh', 'ORD-1', false, true, 'rejected_signature', repeat('a', 64), clock_timestamp())`, [a]);
    const t = (await home(sup)).trouble!;
    expect(t.find((x) => x.id === a)!.reasons.map((r) => [r.code, r.count])).toEqual([["payment_rejected", 1]]);
    expect(t.find((x) => x.id === b)).toBeUndefined();
  });

  it("a clinic with an alert is one matter for Pemilik Platform and Dukungan, first in the list", async () => {
    expect((await has(po, "trouble"))!.n).toBe(1); // the warning above counts too: the same number as Klinik and Kesehatan Sistem (AU-growth-vendor-14)
    const t = await clinic("PT Ganggu Tiga");
    await plant("satusehat_credentials", { tenant_id: "$1" }, [t]);
    await plant("satusehat_outbox", { tenant_id: "$1", created_at: "now() - interval '3 hours'" }, [t]);
    expect(await seen("trouble")).toEqual({ po: "act", po2: "act", onb: "-", sup: "act", fin: "-", aud: "-" });
    const m = inOrder((await home(po)).queue)[0];
    expect(matterView(m, new Date())).toMatchObject({ title: "2 klinik perlu dicek", sub: "Paling lama 3 jam lalu", act: "Lihat Sebabnya" });
    expect(pageCount((await around(sup)).todo, "/vendor/kesehatan")).toBe(2);
    // one number on the three pages: Beranda, the list of clinics, Kesehatan Sistem
    const rows = (await consoleDb.query(`select vendor_console_tenants($1, $2) r`, [sup.tok, IP])).rows[0].r.rows as { state: string; health: string }[];
    expect(rows.filter((x) => x.state !== "closed" && x.health !== "ok")).toHaveLength(2);
    const seenThere = (await consoleDb.query(`select vendor_console_health($1, $2) r`, [sup.tok, IP])).rows[0].r.tenants as { reasons: { tone: string }[] }[];
    expect(seenThere.filter((x) => x.reasons.some((y) => y.tone !== "info"))).toHaveLength(2);
  });

  it("a clinic that opened is called after a week and after a month; a note of the clinic ends it, a clinic that is no longer live is left alone", async () => {
    const [week, month, fresh, gone] = [await clinic("PT Buka Pekan"), await clinic("PT Buka Bulan"), await clinic("PT Buka Kemarin"), await clinic("PT Buka Tutup", "suspended")];
    await wentLive(week, 8); await wentLive(month, 31); await wentLive(fresh, 2); await wentLive(gone, 8);
    expect(await seen("opened", week)).toEqual({ po: "act", po2: "act", onb: "act", sup: "-", fin: "-", aud: "-" });
    expect((await has(onb, "opened", week))!.detail).toBe("7");
    expect((await has(onb, "opened", month))!.detail).toBe("30");
    for (const t of [fresh, gone]) expect(await has(onb, "opened", t)).toBeUndefined();
    await note(week, 5); // written before its seventh day: that is not the call
    expect(await has(onb, "opened", week)).toBeDefined();
    await note(week, 0);
    expect(await has(onb, "opened", week)).toBeUndefined();
    expect(await has(onb, "opened", month)).toBeDefined(); // the note beside it is another clinic's
  });

  it("a clinic that hardly opens the app any more asks for a call, once a week, not in its first three weeks", async () => {
    const [quiet, young] = [await clinic("PT Sepi"), await clinic("PT Baru Sepi")];
    await wentLive(quiet, 60); await wentLive(young, 10);
    expect(await seen("little_used", quiet)).toEqual({ po: "act", po2: "act", onb: "act", sup: "-", fin: "-", aud: "-" });
    expect(matterView((await has(onb, "little_used", quiet))!, new Date()).title).toBe("Tidak memakai aplikasi dalam 7 hari");
    expect(await has(onb, "little_used", young)).toBeUndefined();
    // somebody of the clinic worked on two of the last seven days: still a call; on three days: no more
    const [two, three] = [await clinic("PT Dua Hari"), await clinic("PT Tiga Hari")];
    const worked = (t: string, days: number) => plant("domain_events", { tenant_id: "$1", staff_id: "gen_random_uuid()", occurred_at: "now() - make_interval(days => $2)" }, [t, days]);
    for (const [t, days] of [[two, [0, 1]], [three, [0, 1, 2]]] as const) { await wentLive(t, 60); for (const d of days) await worked(t, d); }
    expect(await has(onb, "little_used", two)).toBeDefined();
    expect(await has(onb, "little_used", three)).toBeUndefined();
    await note(quiet, 1);
    expect(await has(onb, "little_used", quiet)).toBeUndefined();
  });

  it("a support session: the person who asked waits for the Owner; a running one is his banner and a row for the others, without its purpose", async () => {
    const t = await clinic("PT Sesi Satu");
    await plant("support_sessions", { tenant_id: "$1", state: "'pending_approval'", opened_by: "$2", purpose: "'TUJUAN-RAHASIA'" }, [t, sup.id]);
    expect(await seen("support", t)).toEqual({ po: "-", po2: "-", onb: "-", sup: "wait", fin: "-", aud: "-" });
    await raw(`update support_sessions set state = 'active', activated_at = now(), ends_at = now() + interval '1 hour' where tenant_id = $1`, [t]);
    expect((await home(po)).sessions!.map((x) => [x.name, x.mine])).toEqual([["PT Sesi Satu", false]]);
    expect((await around(sup)).sessions.map((x) => x.name)).toEqual(["PT Sesi Satu"]);
    expect((await around(po)).sessions).toEqual([]);
    expect(JSON.stringify(await home(sup))).not.toContain("TUJUAN-RAHASIA");
  });

  it("a person whose role changed keeps no matter, name or banner of a page he can no longer open", async () => {
    const [a, b, gone] = [await clinic("PT Pindah Satu"), await clinic("PT Pindah Dua"), await clinic("PT Pindah Tiga")];
    await plant("support_sessions", { tenant_id: "$1", state: "'pending_approval'", opened_by: "$2" }, [a, sup.id]);
    await plant("support_sessions", { tenant_id: "$1", state: "'active'", opened_by: "$2", activated_at: "now()", ends_at: "now() + interval '1 hour'" }, [b, sup.id]);
    await plant("support_sessions", { tenant_id: "$1", state: "'pending_approval'", opened_by: "$2" }, [gone, sup.id]);
    await raw(`update tenants_registry set lifecycle_state = 'closed' where id = $1`, [gone]);
    await plant("platform_recovery_requests", { state: "'checked'", account_id: "gen_random_uuid()", asked_by: "$1", asked_at: "now()", expires_at: "now() + interval '1 hour'" }, [sup.id]);
    const mine = async () => [(await home(sup)).queue.filter((m) => ["support", "recovery"].includes(m.kind)).map((m) => `${m.kind}:${m.tenant ?? ""}`).sort(), (await around(sup)).sessions.filter((x) => x.tenant_id === b).length];
    expect(await mine()).toEqual([["recovery:", "support:PT Pindah Satu"], 1]); // not the closed clinic
    await raw(`update vendor_staff_roles set role = 'vendor_finance' where staff_id = $1`, [sup.id]);
    try {
      expect(await mine()).toEqual([[], 0]);
    } finally {
      await raw(`update vendor_staff_roles set role = 'support' where staff_id = $1`, [sup.id]);
    }
  });

  it("nobody with Keuangan keeps every clinic from starting: it counts under Profil Perusahaan", async () => {
    const before = (await has(po, "profile"))!.n;
    await raw(`update vendor_staff_roles set role = 'vendor_auditor' where staff_id = $1`, [fin.id]);
    try {
      expect((await has(po, "profile"))!.n).toBe(before + 1);
    } finally {
      await raw(`update vendor_staff_roles set role = 'vendor_finance' where staff_id = $1`, [fin.id]);
    }
  });

  it("nobody active with Keuangan and an authenticator is a matter of the page Tim, for the Pemilik Platform only; menu and bell count it (0660)", async () => {
    const NOBODY = { po: "-", po2: "-", onb: "-", sup: "-", fin: "-", aud: "-" };
    expect(await seen("finance_missing")).toEqual(NOBODY);
    const tim = async (w: Who) => { const { todo } = await around(w); return [pageCount(todo, "/vendor/tim"), bellLines(todo).filter((l) => l.kind === "finance_missing").map((l) => [l.label, l.n, l.href])]; };
    const [n0] = await tim(po);
    const gone: [string, string, string][] = [
      ["role", `update vendor_staff_roles set role = 'vendor_auditor' where staff_id = $1`, `update vendor_staff_roles set role = 'vendor_finance' where staff_id = $1`],
      ["state", `update vendor_staff set state = 'suspended' where id = $1`, `update vendor_staff set state = 'active' where id = $1`],
      ["authenticator", `update auth_user set two_factor_enabled = false where id = (select account_id from vendor_staff where id = $1)`, `update auth_user set two_factor_enabled = true where id = (select account_id from vendor_staff where id = $1)`],
    ];
    for (const [why, off, on] of gone) {
      await raw(off, [fin.id]);
      try {
        for (const [k, w] of all()) if (k !== "fin") expect(Boolean(await has(w, "finance_missing")), `${why} ${k}`).toBe(k === "po" || k === "po2");
        expect(await tim(po), why).toEqual([Number(n0) + 1, [["Belum ada Keuangan", 1, "/vendor/tim"]]]);
        expect(await tim(sup), why).toEqual([0, []]);
        expect(matterView((await has(po, "finance_missing"))!, new Date())).toMatchObject({ title: "Belum ada Keuangan aktif dengan autentikator", href: "/vendor/tim", act: "Buka Tim", waits: null });
      } finally {
        await raw(on, [fin.id]);
      }
    }
    expect(await seen("finance_missing")).toEqual(NOBODY);
  });

  it("access of a colleague is due after 90 days, never one's own", async () => {
    await raw(`update vendor_staff set created_at = now() - interval '91 days' where id = $1`, [po2.id]);
    expect(await seen("access_review")).toEqual({ po: "act", po2: "-", onb: "-", sup: "-", fin: "-", aud: "-" });
  });

  it("notices: an incident that is not over, one past its planned end, a draft for every clinic", async () => {
    const notice = (k: string, extra: Record<string, string>) => plant("platform_notices", { kind: `'${k}'`, title: "'JUDUL'", body: "'ISI'", audience: "'all'", starts_at: "now()", created_by: "$1", command_key: "$2", ...extra }, [po.id, randomBytes(8).toString("hex")]);
    await notice("announcement", { state: "'published'", published_at: "now()", ends_at: "now() + interval '1 day'" });
    expect(await seen("notice")).toMatchObject({ po: "-", sup: "-" });
    await notice("incident", { state: "'investigating'", published_at: "now()" });
    expect(await seen("notice")).toEqual({ po: "act", po2: "act", onb: "-", sup: "act", fin: "-", aud: "-" });
    await notice("maintenance", { state: "'draft'" });
    expect(await seen("notice_draft")).toEqual({ po: "act", po2: "act", onb: "-", sup: "-", fin: "-", aud: "-" });
  });

  it("open billing reviews are one matter per clinic: Keuangan acts, Pemilik Platform waits, closing and reopening update count and time (0668)", async () => {
    const [t, other] = [await clinic("PT Tinjau Satu"), await clinic("PT Tinjau Kosong")];
    await plant("vendor_billing_reviews", { tenant_id: "$1", kind: "'amount_mismatch'", subject_id: "gen_random_uuid()", created_at: "now() - interval '3 days'" }, [t]);
    await plant("vendor_billing_reviews", { tenant_id: "$1", kind: "'amount_mismatch'", subject_id: "gen_random_uuid()", created_at: "now() - interval '1 day'" }, [t]);
    const [r1, r2] = (await h.admin.query<{ id: string }>(`select id from vendor_billing_reviews where tenant_id = $1 order by created_at`, [t])).rows.map((r) => r.id);
    expect(await seen("billing_review", t)).toEqual({ po: "wait", po2: "wait", onb: "-", sup: "-", fin: "act", aud: "-" });
    const mf = (await has(fin, "billing_review", t))!;
    expect(mf.n).toBe(2);
    expect((await around(fin)).todo.billing_review).toBe(2);
    expect((await around(po)).todo.billing_review).toBeUndefined();
    expect(await has(fin, "billing_review", other)).toBeUndefined();
    expect(matterView(mf, new Date())).toMatchObject({ title: "Tagihan: 2 hal perlu ditinjau", href: `/vendor/tagihan/${t}#tinjauan`, act: "Tinjau", waits: null });
    expect(matterView((await has(po, "billing_review", t))!, new Date(), true).waits).toBe("Menunggu Keuangan");
    await plant("vendor_billing_review_events", { tenant_id: "$1", review_id: "$2", step: "1", action: "'close'", by_staff: "$3", reason: "'Sudah dicek Keuangan'", at: "now() - interval '2 hours'" }, [t, r1, fin.id]);
    expect((await has(fin, "billing_review", t))!.n).toBe(1);
    await plant("vendor_billing_review_events", { tenant_id: "$1", review_id: "$2", step: "1", action: "'close'", by_staff: "$3", reason: "'Sudah dicek Keuangan'", at: "now() - interval '2 hours'" }, [t, r2, fin.id]);
    expect(await has(fin, "billing_review", t)).toBeUndefined();
    await plant("vendor_billing_review_events", { tenant_id: "$1", review_id: "$2", step: "2", action: "'reopen'", by_staff: "null", reason: "null", at: "now() - interval '1 hour'" }, [t, r1]);
    const reopenAt = (await h.admin.query<{ at: Date }>(`select at from vendor_billing_review_events where review_id = $1 and step = 2`, [r1])).rows[0].at;
    const back = (await has(fin, "billing_review", t))!;
    expect(back.n).toBe(1);
    expect(Date.parse(back.since!)).toBe(reopenAt.getTime());
  });

  it("a closed incident with personal data not yet told to the clinic stays a matter with its 24-hour clock and without its title (0668)", async () => {
    const cmd = randomBytes(8).toString("hex");
    await plant("platform_notices", {
      kind: "'incident'", state: "'done'", title: "'JUDUL-BOCOR'", body: "'Isi gangguan sintetis'", audience: "'all'",
      starts_at: "now() - interval '30 hours'", published_at: "now() - interval '28 hours'", closed_at: "now() - interval '10 hours'",
      personal_data: "true", known_at: "now() - interval '26 hours 5 minutes'", told_at: "null", created_by: "$1", command_key: "$2",
    }, [po.id, cmd]);
    const nid = (await h.admin.query<{ id: string }>(`select id from platform_notices where command_key = $1`, [cmd])).rows[0].id as string;
    expect(await seen("notice_untold")).toEqual({ po: "act", po2: "act", onb: "-", sup: "act", fin: "-", aud: "-" });
    const hSup = await home(sup);
    expect(JSON.stringify(hSup)).not.toContain("JUDUL-BOCOR");
    const m = hSup.queue.find((x) => x.kind === "notice_untold" && x.id === nid)!;
    const v = matterView(m, new Date(hSup.at));
    expect(v.sub).toBe("Lewat 2 jam dari batas 24 jam");
    expect(v.href).toBe(`/vendor/gangguan/${nid}#data-pribadi`);
    await raw(`update platform_notices set told_at = now() where id = $1`, [nid]);
    expect(await has(sup, "notice_untold")).toBeUndefined();
    await raw(`update platform_notices set told_at = null, personal_data = false where id = $1`, [nid]);
    expect(await has(sup, "notice_untold")).toBeUndefined();
    const fixed = new Date("2026-12-29T12:00:00Z");
    expect(matterView({ kind: "notice_untold", id: nid, tenant_id: null, tenant: null, since: new Date(fixed.getTime() - 5 * 3_600_000).toISOString(), due: null, n: 1, detail: null, waits: false }, fixed).sub)
      .toBe("Sisa 19 jam dari batas 24 jam");
  });

  it("empty transfer bank account is a matter for Keuangan and Pemilik Platform once a clinic exists, silent while pending or approved (0668)", async () => {
    const NOBODY = { po: "-", po2: "-", onb: "-", sup: "-", fin: "-", aud: "-" };
    const ACT = { po: "act", po2: "act", onb: "-", sup: "-", fin: "act", aud: "-" };
    expect(await seen("bank_account_missing")).toEqual(ACT);
    expect(matterView((await has(fin, "bank_account_missing"))!, new Date())).toMatchObject({
      title: "Rekening transfer KlinikMu belum diisi", sub: "Klinik belum bisa membayar tagihan server lewat transfer bank.",
      href: "/vendor/tagihan/pengaturan?ubah=bank_account", act: "Isi Rekening", waits: null,
    });
    await plant("vendor_billing_decisions", { kind: "'bank_account'", state: "'pending'", requested_by: "$1", requested_as: "'vendor_finance'" }, [fin.id]);
    const did = (await h.admin.query<{ id: string }>(`select id from vendor_billing_decisions where kind = 'bank_account' order by requested_at desc limit 1`)).rows[0].id as string;
    expect(await seen("bank_account_missing")).toEqual(NOBODY);
    expect(await has(po, "billing_value")).toMatchObject({ detail: "bank_account" });
    await raw(`update vendor_billing_decisions set state = 'cancelled' where id = $1`, [did]);
    expect(await seen("bank_account_missing")).toEqual(ACT);
    await raw(`update vendor_billing_decisions set state = 'approved' where id = $1`, [did]);
    expect(await seen("bank_account_missing")).toEqual(NOBODY);
    await raw(`update vendor_billing_decisions set state = 'rejected' where id = $1`, [did]);
    expect(await seen("bank_account_missing")).toEqual(ACT);
  });

  it("the latest changes: names and codes for Pemilik Platform and Auditor; looking at a page is no change", async () => {
    const r = (await home(aud)).actions!;
    expect(r.length).toBeGreaterThan(0);
    expect(r.length).toBeLessThanOrEqual(6);
    // A refusal that only asked for a new code is no news; another refusal is.
    const denied = (why: string) => h.admin.query(`select vendor_log($1, $2, 'platform_owner', 'billing_read', null, null, 'denied', $3, $4)`, [po.id, po.acc, why, IP]);
    await denied("role_not_held");
    await denied("totp_not_verified");
    expect((await home(aud)).actions![0]).toMatchObject({ action: "billing_read", outcome: "denied", reason: "role_not_held", actor: "Pemilik Platform Satu" });
    expect(r.every((a) => a.outcome === "denied" || !/^console_|_read$/.test(a.action))).toBe(true);
  });
});

describe("every matter leads somewhere", () => {
  it("each row a role gets has words, and a page this role may open", async () => {
    const roles = { po: "platform_owner", po2: "platform_owner", onb: "onboarding", sup: "support", fin: "vendor_finance", aud: "vendor_auditor" } as const;
    for (const [k, w] of all()) {
      const r = await home(w);
      for (const m of r.queue) {
        expect(Object.keys(MATTER), m.kind).toContain(m.kind);
        const v = matterView(m, new Date());
        expect(v.title, m.kind).not.toMatch(/undefined|null|NaN/);
        expect(mayOpen([roles[k]], MATTER[m.kind].page), `${k} ${m.kind}`).toBe(true);
      }
      const a = await around(w);
      expect(bellLines(a.todo).reduce((s, l) => s + l.n, 0), k).toBe(Object.values(a.todo).reduce((s, x) => s + x, 0));
    }
  });

  it("an unknown kind stays visible without a link; every kind of the menu counts for a row of the menu", () => {
    expect(matterView({ kind: "baru_sekali", id: null, tenant_id: null, tenant: null, since: null, due: null, n: 1, detail: null, waits: false }, new Date())).toMatchObject({ title: "Hal lain yang menunggu", href: null });
    expect(bellLines({ baru_sekali: 2, transfer: 1 }).map((l) => [l.label, l.n, l.href])).toEqual([["Transfer bank", 1, "/vendor/tagihan"], ["Hal lain", 2, "/vendor"]]);
    // The bell keeps the filter of a matter (A15-28); a place on Beranda itself is no address from another page.
    expect(bellLines({ demo_new: 1, domain_step: 1, trouble: 1, notice: 1 }).map((l) => l.href).sort()).toEqual(["/vendor/domain?bagian=tindakan", "/vendor/gangguan", "/vendor/kesehatan", "/vendor/pengajuan-demo?status=baru"]);
    const pages = navFor(VENDOR_ROLES).map((p) => p.href);
    for (const d of Object.values(MATTER)) expect(pages).toContain(d.page);
  });

  it("bell lines and menu counts cover billing_review, notice_untold and bank_account_missing", () => {
    const todo = { notice_untold: 1, billing_review: 2, bank_account_missing: 1 };
    expect(bellLines(todo).map((l) => l.href).sort()).toEqual(["/vendor/gangguan", "/vendor/tagihan", "/vendor/tagihan/pengaturan?ubah=bank_account"]);
    expect(pageCount(todo, "/vendor/tagihan")).toBe(3);
  });
});

describe("who may read it", () => {
  it("refuses a clinic session, a person who left, a wrong network and an old check, and logs it", async () => {
    const left = await account();
    const c = await owner.connect();
    try {
      await createVendorStaff(c, callerOf(po.acc), left, "Orang Keluar", ["support"]);
    } finally {
      c.release();
    }
    const tok = await session(left);
    expect((await readHome(consoleDb, { token: tok, ip: IP })).ok).toBe(true);
    await raw(`update vendor_staff set state = 'exited' where account_id = $1`, [left]);
    const cases: [string, string][] = [[tok, IP], [await session(po.acc, "app"), IP], ["tidak-ada", IP], [await session(po.acc, "vendor", "13 hours"), IP]];
    for (const [token, ip] of cases) for (const read of [readHome, readAround]) expect(await read(consoleDb, { token, ip }), token).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    expect((await h.admin.query(`select distinct action from vendor_actions where outcome = 'denied' and action in ('console_home','console_shell') order by 1`)).rows.map((r) => r.action)).toEqual(["console_home", "console_shell"]);
  });

  it("the queue itself is for no login role, and the clinic app may call none of the three", async () => {
    const appDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 1 }, APP_GROUP_ROLE);
    try {
      await expect(consoleDb.query(`select * from vendor_home_queue($1, array['platform_owner'], now())`, [po.id])).rejects.toMatchObject({ code: "42501" });
      for (const f of ["vendor_console_home", "vendor_console_shell"]) await expect(appDb.query(`select ${f}($1, $2)`, [po.tok, IP])).rejects.toMatchObject({ code: "42501" });
    } finally {
      await appDb.end();
    }
  });
});

describe("search", () => {
  const items: Found[] = [
    { key: "a", href: "/vendor/tagihan", label: "Tagihan Server", words: "invoice pajak", kind: "page", icon: null },
    ...Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, href: `/vendor/tenant/${i}`, label: `PT Ayu ${i}`, words: "PST", kind: "clinic" as const, icon: null })),
  ];
  it("pages first, clinics by name or branch code, every word must match, accents and case do not matter", () => {
    expect(search(items, "").map((x) => x.key)).toEqual(["a"]);
    expect(search(items, "INVOICE").map((x) => x.key)).toEqual(["a"]);
    expect(search(items, "áyu 7").map((x) => x.key)).toEqual(["k7"]);
    expect(search(items, "pst")).toHaveLength(8);
    expect(search(items, "tagihan ayu")).toEqual([]);
  });
});
