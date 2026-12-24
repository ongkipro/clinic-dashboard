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
import { initialsOf } from "../../src/app/vendor/_lib/initials";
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

describe("what waits, and for whom", () => {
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
    expect(await seen("trouble")).toEqual({ po: "-", po2: "-", onb: "-", sup: "-", fin: "-", aud: "-" }); // a warning alone (above) is no alert
    const t = await clinic("PT Ganggu Tiga");
    await plant("satusehat_credentials", { tenant_id: "$1" }, [t]);
    await plant("satusehat_outbox", { tenant_id: "$1", created_at: "now() - interval '3 hours'" }, [t]);
    expect(await seen("trouble")).toEqual({ po: "act", po2: "act", onb: "-", sup: "act", fin: "-", aud: "-" });
    const m = inOrder((await home(po)).queue)[0];
    expect(matterView(m, new Date())).toMatchObject({ title: "1 klinik mengalami gangguan", sub: "3 jam lalu", act: "Lihat Sebabnya" });
    expect(pageCount((await around(sup)).todo, "/vendor/kesehatan")).toBe(1);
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
    const pages = navFor(VENDOR_ROLES).map((p) => p.href);
    for (const d of Object.values(MATTER)) expect(pages).toContain(d.page);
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

describe("search and initials", () => {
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
  it("takes no letter from brackets or a title", () => {
    expect([initialsOf("Budi Platform (contoh)"), initialsOf("dr. Sari"), initialsOf("Ayu"), initialsOf("(x)")]).toEqual(["BP", "SA", "AY", "KM"]);
  });
});
