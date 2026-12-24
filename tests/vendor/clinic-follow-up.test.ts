// v-clinics (drizzle/0402, 0404, 0405): the console follows a clinic from the request to the day it leaves.
// - why a clinic is in trouble, with count and age; a service that was never connected is no trouble (vendor_tenant_health_reasons)
// - step, open points and whose turn it is (vendor_clinic_stage); days of use (vendor_tenant_used_days): never a person
// - contact and notes: four roles write, the auditor neither reads nor writes, a double press makes one note, a note is never changed
// - closure: only from Keluar, only after the clinic took its data or the reason and the notice are written, two people, applied by the worker
// - demo application: entry by hand, next date and holder, one clinic for one application
// - TEN-17: a patient's name and number planted in the clinic never come out, a second clinic's figures never mix, every refusal is logged.
// Synthetic data only.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, EXECUTOR_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignRole, createMembership } from "../../src/modules/org/identity";
import { addDemoApplication, type DemoByHand, demoApplication, demoApplications, followDemoApplication, joinDemoApplication, setDemoApplication } from "../../src/modules/vendor/demo/demo";
import { cancelLifecycle, decideLifecycle, listLifecycle, requestClosure, runLifecycleExecutor } from "../../src/modules/vendor/lifecycle/lifecycle";
import { bootstrapVendor, createVendorStaff, type VendorCaller } from "../../src/modules/vendor/staff/staff";
import { PROBLEMS } from "../../src/app/vendor/sesi/model";
import { reasonWords, stageView } from "../../src/modules/vendor/tenants/health";
import { addClinicNote, call, setClinicContact, tenantDetail, type TenantDetail, withdrawClinicNote } from "../../src/modules/vendor/tenants/tenants";
import { createHarness, type Harness, testPool } from "../rls/harness";

const IP = "203.0.113.61";
let h: Harness;
let owner: pg.Pool, consoleDb: pg.Pool, exec: pg.Pool, app: pg.Pool;
let n = 0;
type Who = { acc: string; tok: string };
let po: Who, po2: Who, onb: Who, sup: Who, fin: Who, aud: Who;
const as = (w: Who | string) => ({ token: typeof w === "string" ? w : w.tok, ip: IP });
const callerOf = (accountId: string): VendorCaller => ({ accountId, ip: IP, mfaAt: new Date() });
const key = () => `k-${randomBytes(8).toString("hex")}`;
const day = (offset = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + offset * 86_400_000));
const last = async () => (await h.admin.query(`select action, outcome, reason_code, tenant_id from vendor_actions order by seq desc limit 1`)).rows[0];
async function account() {
  return (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, true) returning id`, [`cf${++n}@vendor-sintetis.test`])).rows[0].id as string;
}
async function session(acc: string, ago = "0 minutes", surface = "vendor") {
  const tok = `cf${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', $4, now() - $3::interval)`, [acc, tok, ago, surface]);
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
type Clinic = { id: string; branch: string; staff: string };
async function clinic(name: string, state = "live"): Promise<Clinic> {
  const id = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [id, name]);
  const branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'PST', 'Cabang Pusat', 'Asia/Jakarta') returning id`, [id])).rows[0].id as string;
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('C', $1) returning id`, [`k${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: id, accountId: acc, displayName: "Pemilik Sintetis Rahasia" });
  await assignRole(h.admin, { tenantId: id, staffId, role: "owner" });
  return { id, branch, staff: staffId };
}
const moved = (c: Clinic, from: string, to: string, ago: string) =>
  raw(`insert into tenant_lifecycle_events (tenant_id, from_state, to_state, reason, actor_kind, actor, at) values ($1, $2, $3, 'Fixture perpindahan status', 'service', 'cf.fixture', now() - $4::interval)`, [c.id, from, to, ago]);
const exported = (c: Clinic, ago: string, downloads: number) =>
  plant("tenant_exports", { tenant_id: "$1", state: "'ready'", requested_by: "$2", command_key: "$3", completed_at: "now() - $4::interval", expires_at: "now() + interval '3 days'", file_count: "12", manifest_sha256: "repeat('ab', 32)", download_count: "$5" },
    [c.id, c.staff, key(), ago, downloads]);
type Row = { id: string; fee: number | null; fee_source: string | null; payment: string | null; health: string; health_reasons: { code: string; count: number; oldest_seconds: number | null; tone: string }[]; stage: TenantDetail["stage"]; used_days_7: number; branch_code: string };
async function list(w: Who) {
  const r = await call<{ rows: Row[] }>(consoleDb, `select vendor_console_tenants($1, $2) as r`, [w.tok, IP]);
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.rows;
}
const rowOf = async (w: Who, c: Clinic) => (await list(w)).find((r) => r.id === c.id)!;
async function detail(w: Who, c: Clinic) {
  const r = await tenantDetail(consoleDb, as(w), c.id);
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
}

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  consoleDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 4 }, VENDOR_GROUP_ROLE);
  exec = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [EXECUTOR_GROUP_ROLE])), max: 3 }, EXECUTOR_GROUP_ROLE);
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 }, APP_GROUP_ROLE);
  const c = await owner.connect();
  try {
    const PO = await account();
    await bootstrapVendor(c, PO, "Pemilik Platform Satu", "203.0.113.0/24", "Kantor KlinikMu");
    const make = async (name: string, roles: string[]): Promise<Who> => {
      const acc = await account();
      await createVendorStaff(c, callerOf(PO), acc, name, roles as never);
      return { acc, tok: await session(acc) };
    };
    po = { acc: PO, tok: await session(PO) };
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
  for (const p of [consoleDb, exec, app, owner]) await p?.end();
  await h?.close();
});

describe("Klinik: why, how far, how often", () => {
  it("names the reason with count and age, only for the clinic it belongs to; an unconnected service is no trouble", async () => {
    const a = await clinic("PT Sebab Satu");
    const b = await clinic("PT Sebab Dua");
    const queued = (c: Clinic, age: string) => raw(`insert into satusehat_outbox (tenant_id, branch_id, visit_id, revision, exam_version_id, created_at) values ($1, $2, gen_random_uuid(), 1, gen_random_uuid(), now() - $3::interval)`, [c.id, c.branch, age]);
    for (const age of ["3 hours", "2 hours"]) await queued(a, age);
    expect(await rowOf(sup, a)).toMatchObject({ health: "ok", health_reasons: [{ code: "satusehat_not_connected", tone: "info", count: 2 }] });
    await plant("satusehat_credentials", { tenant_id: "$1" }, [a.id]);
    const row = await rowOf(sup, a);
    expect(row).toMatchObject({ health: "alert", branch_code: "PST", health_reasons: [{ code: "satusehat_waiting", tone: "alert", count: 2 }] });
    expect(row.health_reasons[0].oldest_seconds).toBeGreaterThanOrEqual(10_800);
    expect(reasonWords(row.health_reasons[0] as never)).toBe("2 data SATUSEHAT belum terkirim, paling lama 3 jam");
    expect(await rowOf(sup, b)).toMatchObject({ health: "ok", health_reasons: [] });
  });

  it("counts days of use, not people or actions, and nothing of a patient comes out", async () => {
    const a = await clinic("PT Pakai Satu");
    const b = await clinic("PT Pakai Dua");
    const event = (days: number, staff: string | null) =>
      plant("domain_events", { tenant_id: "$1", staff_id: "$3", occurred_at: "now() - make_interval(days => $2)",
        id: "(lpad(to_hex(floor(extract(epoch from now() - make_interval(days => $2)) * 1000)::bigint), 12, '0') || '7' || substr(replace(gen_random_uuid()::text, '-', ''), 14))::uuid" }, [a.id, days, staff]);
    for (const d of [0, 0, 2, 9]) await event(d, a.staff);
    await event(1, null); // the system, not a person
    await plant("patients", { tenant_id: "$1", full_name: "'Pasien Bocor Sintetis'" }, [a.id]);
    expect((await h.admin.query(`select count(*)::int n from patients where tenant_id = $1`, [a.id])).rows[0].n).toBe(1);
    expect((await rowOf(aud, a)).used_days_7).toBe(2);
    expect((await rowOf(aud, b)).used_days_7).toBe(0);
    for (const w of [po, onb, sup, fin, aud]) {
      const out = JSON.stringify([await list(w), await detail(w, a)]);
      expect(out).not.toContain("Bocor");
      expect(out).not.toContain("Rahasia"); // nor a name of the clinic's own staff
    }
  });

  it("the step before the preparation, and whose turn it is", async () => {
    const a = await clinic("PT Langkah Satu", "provisioning");
    expect((await rowOf(onb, a)).stage).toMatchObject({ step: "agreement", still_days: 0 });
    const s = (await rowOf(onb, a)).stage!;
    expect(stageView(s)).toMatchObject({ turn: "Klinik", next: "Owner menyetujui Perjanjian Pengolahan Data" });
    await raw(`update tenants_registry set lifecycle_state = 'onboarding' where id = $1`, [a.id]);
    const p = (await rowOf(onb, a)).stage!;
    expect(p).toMatchObject({ step: "preparing", total: 7 });
    expect(p.blockers).toContain("checklist:not_seeded");
    expect(p.clinic_open + p.vendor_open).toBe(p.blockers.length);
    expect((await rowOf(onb, await clinic("PT Langkah Dua"))).stage).toBeNull();
  });

  it("only the roles of Tagihan Server see the fee, the payment and what is open", async () => {
    const a = await clinic("PT Biaya");
    for (const w of [po, fin, aud]) expect(await rowOf(w, a)).toMatchObject({ fee: 1_000_000, payment: "none" });
    for (const w of [onb, sup]) {
      expect(await rowOf(w, a)).toMatchObject({ fee: null, fee_source: null, payment: null });
      expect((await detail(w, a)).bill).toBeNull();
    }
    expect((await detail(fin, a)).bill).toEqual({ open: 0, total: 0, due_date: null });
  });

  it("counts of the preparation: only while it runs, only with the clinic's permission, only two roles", async () => {
    const facts = (w: Who | string, id: string | null) => call<Record<string, unknown>>(consoleDb, `select vendor_console_onboarding_facts($1, $2, $3) as r`, [as(w).token, IP, id], { tenant: id });
    const a = await clinic("PT Fakta", "onboarding");
    expect(await facts(onb, a.id)).toMatchObject({ ok: false, reason: "grant_not_active" });
    expect(await facts(onb, (await clinic("PT Fakta Buka")).id)).toMatchObject({ ok: false, reason: "not_onboarding" });
    for (const w of [sup, fin, aud]) expect(await facts(w, a.id)).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await facts(onb, null)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await last()).toMatchObject({ action: "onboarding_facts_read", outcome: "denied" });
  });
});

describe("Kontak dan Catatan", () => {
  const contact = { name: "Ibu Kontak", position: "Manajer", whatsapp: "+6281200001111", email: "" };
  it("saved by four roles, refused for the auditor, a stale second step, a clinic session and an unknown clinic; the auditor does not read it", async () => {
    const a = await clinic("PT Kontak");
    for (const w of [po, onb, sup, fin]) expect((await setClinicContact(consoleDb, as(w), a.id, contact)).ok).toBe(true);
    expect((await detail(sup, a)).contact).toMatchObject({ name: "Ibu Kontak", whatsapp: "+6281200001111", email: null, updated_by: "Staf Keuangan" });
    expect(await detail(aud, a)).toMatchObject({ contact: null, notes: null });
    expect(await setClinicContact(consoleDb, as(aud), a.id, contact)).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await setClinicContact(consoleDb, as(await session(sup.acc, "11 minutes")), a.id, contact)).toMatchObject({ ok: false, reason: "totp_not_verified" });
    expect((await setClinicContact(consoleDb, as(await session(sup.acc, "0 minutes", "app")), a.id, contact)).ok).toBe(false);
    expect(await setClinicContact(consoleDb, as(sup), "00000000-0000-7000-8000-000000000000", contact)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await setClinicContact(consoleDb, as(sup), a.id, { ...contact, whatsapp: "" })).toMatchObject({ ok: false, reason: "contact_unreachable" });
    expect(await setClinicContact(consoleDb, as(sup), a.id, { ...contact, whatsapp: "0812" })).toMatchObject({ ok: false, reason: "invalid_whatsapp" });
    expect(await last()).toMatchObject({ action: "clinic_contact_set", outcome: "denied", reason_code: "invalid_whatsapp" });
  });

  it("a note: once per press, withdrawn by its writer or a platform owner, never changed, never in the other clinic", async () => {
    const a = await clinic("PT Catatan Satu");
    const b = await clinic("PT Catatan Dua");
    const k = key();
    const [x, y] = await Promise.all([addClinicNote(consoleDb, as(onb), a.id, k, "Owner minta pelatihan kasir"), addClinicNote(consoleDb, as(onb), a.id, k, "Owner minta pelatihan kasir")]);
    expect(x.ok && y.ok && x.data.id === y.data.id).toBe(true);
    expect(await addClinicNote(consoleDb, as(onb), b.id, k, "Owner minta pelatihan kasir")).toMatchObject({ ok: false, reason: "key_reused" });
    expect(await addClinicNote(consoleDb, as(aud), a.id, key(), "Catatan auditor")).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await addClinicNote(consoleDb, as(onb), a.id, key(), "x")).toMatchObject({ ok: false, reason: "invalid_input" });
    expect((await detail(onb, a)).notes).toHaveLength(1);
    expect((await detail(onb, b)).notes).toEqual([]);
    const id = x.ok ? x.data.id : "";
    expect(await withdrawClinicNote(consoleDb, as(sup), id)).toMatchObject({ ok: false, reason: "not_note_writer" });
    expect((await withdrawClinicNote(consoleDb, as(po), id)).ok).toBe(true);
    expect((await withdrawClinicNote(consoleDb, as(onb), id)).ok).toBe(true); // twice is once
    expect((await detail(onb, a)).notes![0]).toMatchObject({ body: null, by: "Staf Penyiapan", mine: true });
    await expect(h.admin.query(`update vendor_clinic_notes set body = 'lain' where id = $1`, [id])).rejects.toMatchObject({ code: "42501" });
    await expect(h.admin.query(`delete from vendor_clinic_notes where id = $1`, [id])).rejects.toMatchObject({ code: "42501" });
    for (const pool of [app, consoleDb]) for (const t of ["vendor_clinic_notes", "vendor_clinic_contacts"]) await expect(pool.query(`select 1 from ${t}`)).rejects.toMatchObject({ code: "42501" });
    await expect(app.query(`select vendor_console_clinic_note_add($1, $2, $3, $4, $5)`, [onb.tok, IP, a.id, key(), "Lewat aplikasi klinik"])).rejects.toMatchObject({ code: "42501" });
  });
});

describe("Penutupan klinik yang keluar", () => {
  const want = { reason: "Kontrak berakhir dan data sudah diserahkan", noExport: "", toldBy: null, toldOn: null };
  it("needs the export the clinic took after it began to leave, two people, and the worker", async () => {
    const a = await clinic("PT Keluar Satu", "exit");
    await moved(a, "live", "exit", "10 days");
    expect(await requestClosure(consoleDb, as(po), a.id, want)).toMatchObject({ ok: false, reason: "export_missing" });
    await exported(a, "20 days", 3); // before it began to leave
    expect(await requestClosure(consoleDb, as(po), a.id, want)).toMatchObject({ ok: false, reason: "export_missing" });
    await exported(a, "2 days", 0); // finished, never taken
    expect((await detail(po, a)).exit).toMatchObject({ days: 10, export: { downloads: 0, files: 12, has_checksum: true, available: true } });
    expect(await requestClosure(consoleDb, as(po), a.id, want)).toMatchObject({ ok: false, reason: "export_missing" });
    await exported(a, "1 day", 1);
    for (const w of [onb, sup, fin, aud]) expect(await requestClosure(consoleDb, as(w), a.id, want)).toMatchObject({ ok: false, reason: "role_not_held" });
    const r = await requestClosure(consoleDb, as(po), a.id, want);
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(await requestClosure(consoleDb, as(po2), a.id, want)).toMatchObject({ ok: false, reason: "already_pending" });
    expect((await decideLifecycle(consoleDb, as(po), r.data.id, true, "Disetujui sendiri")).ok).toBe(false);
    const rows = await listLifecycle(consoleDb, as(po2), a.id);
    expect(rows.ok && rows.data.rows[0]).toMatchObject({ kind: "closure", state: "pending", handover: { files: 12 } });
    expect((await decideLifecycle(consoleDb, as(po2), r.data.id, true, "Serah terima lengkap")).ok).toBe(true);
    expect((await detail(po, a)).state).toBe("exit"); // approval does not apply
    expect(await runLifecycleExecutor(exec)).toMatchObject({ applied: 1, failed: 0 });
    expect(await detail(po, a)).toMatchObject({ state: "closed", exit: { closed_at: expect.any(String) } });
    expect((await h.admin.query(`select count(*)::int n from staff where tenant_id = $1`, [a.id])).rows[0].n).toBe(1); // nothing deleted
  });

  it("without an export only with the reason and the notice, which the second person reads; never from another state", async () => {
    const a = await clinic("PT Keluar Dua", "exit");
    await moved(a, "live", "exit", "40 days");
    const no = { ...want, noExport: "Owner menyatakan tidak perlu salinan data" };
    expect(await requestClosure(consoleDb, as(po), a.id, no)).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await requestClosure(consoleDb, as(po), a.id, { ...no, toldBy: "email", toldOn: day(-60) })).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await requestClosure(consoleDb, as(po), a.id, { ...no, toldBy: "email", toldOn: day(1) })).toMatchObject({ ok: false, reason: "invalid_input" });
    const r = await requestClosure(consoleDb, as(po), a.id, { ...no, toldBy: "email", toldOn: day(-3) });
    if (!r.ok) throw new Error(JSON.stringify(r));
    const rows = await listLifecycle(consoleDb, as(po2), a.id);
    expect(rows.ok && rows.data.rows[0].handover).toMatchObject({ no_export: no.noExport, told_by: "email", told_on: day(-3) });
    expect((await cancelLifecycle(consoleDb, as(po), r.data.id)).ok).toBe(true);
    for (const s of ["live", "suspended", "closed", "onboarding"]) expect(await requestClosure(consoleDb, as(po), (await clinic(`PT Bukan ${s}`, s)).id, want)).toMatchObject({ ok: false, reason: "not_a_step" });
    expect((await requestClosure(consoleDb, as(po), null, want)).ok).toBe(false);
  });
});

describe("Pengajuan Demo dengan tangan sampai menjadi klinik", () => {
  const hand = (over: Partial<DemoByHand> = {}): DemoByHand => ({
    clinic: "Klinik Telepon Sintetis", city: "Kota Sintetis", branches: "1", name: "Ani Sintetis", role: "owner", whatsapp: `+62813${String(10_000_000 + ++n)}`, email: "", system: "", notes: "",
    channel: "phone", agreedOn: day(-1), followUpOn: day(2), ...over,
  });
  const add = (w: Who, k: string, a: DemoByHand) => addDemoApplication(consoleDb, as(w), k, a, "2026-12-24");
  it("is entered once, with consent, a next date and its holder", async () => {
    const k = key(), a = hand();
    const [x, y] = await Promise.all([add(onb, k, a), add(onb, k, a)]);
    if (!x.ok || !y.ok) throw new Error(JSON.stringify([x, y]));
    expect(x.data.id).toBe(y.data.id);
    expect(await add(onb, key(), a)).toMatchObject({ ok: false, reason: "already_applied" });
    for (const w of [sup, fin, aud]) expect(await add(w, key(), hand())).toMatchObject({ ok: false, reason: "role_not_held" });
    for (const bad of [{ channel: "surat" }, { agreedOn: null }, { agreedOn: day(1) }, { followUpOn: day(-1) }, { whatsapp: "0812" }, { clinic: "x" }, { role: "" }]) expect(await add(onb, key(), hand(bad))).toMatchObject({ ok: false, reason: "invalid_input" });
    const d = await demoApplication(consoleDb, as(po), x.data.id);
    if (!d.ok) throw new Error(JSON.stringify(d));
    expect(d.data.application).toMatchObject({ source: "konsol", consent_channel: "phone", follow_up_on: day(2), assigned_to: "Staf Penyiapan", tenant_id: null });
    expect(d.data.staff.map((s) => s.name)).toEqual(["Pemilik Platform Dua", "Pemilik Platform Satu", "Staf Penyiapan"]);
    const list = await demoApplications(consoleDb, as(onb), null);
    expect(list.ok && list.data.rows.find((r) => r.id === x.data.id)).toMatchObject({ follow_up_on: day(2), assigned_to: "Staf Penyiapan" });
    const supId = (await h.admin.query(`select id from vendor_staff where account_id = $1`, [sup.acc])).rows[0].id as string;
    expect(await followDemoApplication(consoleDb, as(onb), x.data.id, day(5), supId)).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await followDemoApplication(consoleDb, as(fin), x.data.id, day(5), null)).toMatchObject({ ok: false, reason: "role_not_held" });
    expect((await followDemoApplication(consoleDb, as(po), x.data.id, null, null)).ok).toBe(true);
  });

  it("becomes one clinic, takes the contact along and keeps its last status", async () => {
    const r = await add(onb, key(), hand({ role: "manajer" }));
    if (!r.ok) throw new Error(JSON.stringify(r));
    const a = await clinic("PT Dari Demo", "provisioning");
    expect(await joinDemoApplication(consoleDb, as(sup), r.data.id, a.id)).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await joinDemoApplication(consoleDb, as(onb), r.data.id, (await clinic("PT Sudah Buka")).id)).toMatchObject({ ok: false, reason: "clinic_has_application" });
    for (let i = 0; i < 2; i++) expect((await joinDemoApplication(consoleDb, as(onb), r.data.id, a.id)).ok).toBe(true);
    const d = await demoApplication(consoleDb, as(onb), r.data.id);
    if (!d.ok) throw new Error(JSON.stringify(d));
    expect(d.data.application).toMatchObject({ state: "jadi_tenant", tenant_id: a.id, follow_up_on: null });
    expect(d.data.events).toHaveLength(1);
    expect((await detail(onb, a)).contact).toMatchObject({ name: "Ani Sintetis", position: "Manajer" });
    expect(await joinDemoApplication(consoleDb, as(onb), r.data.id, (await clinic("PT Lain", "provisioning")).id)).toMatchObject({ ok: false, reason: "became_tenant" });
    expect(await setDemoApplication(consoleDb, as(onb), r.data.id, "baru", "jadi_tenant", "")).toMatchObject({ ok: false, reason: "became_tenant" });
  });
});

describe("Sesi Dukungan", () => {
  it("every problem offers only data a session can open, under the name the database gives it", async () => {
    const open = new Set((await h.admin.query(`select table_name from support_object_kinds where support_class <> 'never'`)).rows.map((r) => r.table_name));
    expect(PROBLEMS.flatMap((p) => p.tables).filter((t) => !open.has(`public.${t}`))).toEqual([]);
  });
});
