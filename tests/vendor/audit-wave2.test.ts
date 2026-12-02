// HYG-AUDIT-2 lane r3-vendor (0146) on a real database, through the console's own module calls on a clinic_vendor pool:
//   A-01 DEC-042: an empty allowlist admits any address; one entry enforces it again (sign-in helper and guard alike).
//   G-28 Profil Vendor: a save clears the placeholder and writes one vendor_profile_changes row per field; the residency opinion;
//        other vendor roles and bad values are refused and logged.
//   A-19 PR-97 vendor evidence: submit → another platform owner approves (the submitter cannot) → the real-patient gate's vendor
//        obligation opens; revoke closes it; the residency item must match the profile checksum.
//   G-04 lifecycle maker-checker: support requests a suspension, the requester cannot approve, a platform owner approves, the
//        executor applies it; a role outside vendor_request_roles is refused; no request for another tenant's state.
//   G-34 the audit list and export name the acting person.
//   G-03 the support list marks the caller's own sessions (`mine`) and lists the supportable kinds.
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import {
  decideVendorEvidence, listVendorActions, readVendorProfile, saveVendorProfile, setIpEnforcement, setVendorResidencyOpinion, submitVendorEvidence,
} from "../../src/modules/vendor/console/console";
import { exportVendorActionsCsv } from "../../src/modules/vendor/console/audit.export";
import { applyLifecycleRequest, cancelLifecycle, decideLifecycle, listLifecycle, requestLifecycle } from "../../src/modules/vendor/lifecycle/lifecycle";
import { bootstrapVendor, createVendorStaff, type VendorCaller } from "../../src/modules/vendor/staff/staff";
import { listSessions, openSession } from "../../src/modules/vendor/support/support";
import { createHarness, type Harness, testPool } from "../rls/harness";

let h: Harness;
let owner: pg.Pool;
let consoleDb: pg.Pool;
let exec: pg.Pool;
let n = 0;
const IP = "203.0.113.10";
const OUTSIDE = "198.51.100.7";
const caller = (accountId: string): VendorCaller => ({ accountId, ip: IP, mfaAt: new Date() });
const as = (token: string, ip = IP) => ({ token, ip });
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function account(): Promise<string> {
  return (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, true) returning id`, [`w2-${++n}@vendor-sintetis.test`])).rows[0].id as string;
}
async function session(acc: string): Promise<string> {
  const tok = `tok${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now())`, [acc, tok]);
  return tok;
}
async function tenant(state = "live"): Promise<string> {
  const id = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [id, `PT Klinik Sintetis ${++n}`]);
  return id;
}
const last = async () => (await h.admin.query(`select action, outcome, reason_code, staff_id from vendor_actions order by seq desc limit 1`)).rows[0];
const changes = async () => Number((await h.admin.query(`select count(*) n from vendor_profile_changes`)).rows[0].n);

let PO: string; let PO2: string; let SUP: string; let FIN: string; let AUD: string;
let poTok: string; let po2Tok: string; let supTok: string; let finTok: string; let audTok: string;

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 3 });
  consoleDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 3 }, VENDOR_GROUP_ROLE);
  exec = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor"])), max: 1 });
  const c = await owner.connect();
  try {
    PO = await account();
    // DEC-042: bootstrap without a range (no allowlist entry).
    await bootstrapVendor(c, PO, "Pemilik Satu", null as unknown as string, "");
    PO2 = await account(); SUP = await account(); FIN = await account(); AUD = await account();
    await createVendorStaff(c, caller(PO), PO2, "Pemilik Dua", ["platform_owner"]);
    await createVendorStaff(c, caller(PO), SUP, "Dukungan Satu", ["support"]);
    await createVendorStaff(c, caller(PO), FIN, "Keuangan Satu", ["vendor_finance"]);
    await createVendorStaff(c, caller(PO), AUD, "Auditor Satu", ["vendor_auditor"]);
  } finally {
    c.release();
  }
  poTok = await session(PO); po2Tok = await session(PO2); supTok = await session(SUP); finTok = await session(FIN); audTok = await session(AUD);
});
afterAll(async () => {
  await exec?.end();
  await consoleDb?.end();
  await owner?.end();
  await h?.close();
});

describe("A-01 DEC-042: an explicit enforcement switch, off by default", () => {
  const allowed = async (ip: string) => (await consoleDb.query(`select vendor_console_ip_allowed($1) ok`, [ip])).rows[0].ok as boolean;
  const enforced = async () => (await h.admin.query(`select ip_enforced e from vendor_console_settings where id = 1`)).rows[0].e as boolean;

  it("switch off (default): any address passes, with or without entries", async () => {
    expect(await enforced()).toBe(false);
    for (const ip of [IP, OUTSIDE, "", "not-an-ip"]) expect(await allowed(ip), ip).toBe(true);
    await h.admin.query(`insert into vendor_ip_allowlist (cidr, label) values ('203.0.113.0/24', 'Kantor vendor')`);
    try {
      for (const ip of [IP, OUTSIDE]) expect(await allowed(ip), ip).toBe(true);
      expect(await readVendorProfile(consoleDb, as(poTok, OUTSIDE))).toMatchObject({ ok: true, data: { ipEnforced: false, allowlistCount: 1 } });
    } finally {
      await h.admin.query(`delete from vendor_ip_allowlist`);
    }
  });

  it("switch on with entries: only listed ranges pass; the guard refuses and logs", async () => {
    await h.admin.query(`insert into vendor_ip_allowlist (cidr, label) values ('203.0.113.0/24', 'Kantor vendor')`);
    await h.admin.query(`update vendor_console_settings set ip_enforced = true where id = 1`);
    try {
      expect(await allowed(IP)).toBe(true);
      for (const ip of [OUTSIDE, "", "not-an-ip"]) expect(await allowed(ip), ip).toBe(false);
      expect(await readVendorProfile(consoleDb, as(poTok, OUTSIDE))).toMatchObject({ ok: false, reason: "ip_not_allowed" });
      expect(await last()).toMatchObject({ action: "profile_read", outcome: "denied", reason_code: "ip_not_allowed" });
      expect(await saveVendorProfile(consoleDb, as(poTok, OUTSIDE), { fields: { nib: "1234567890123" }, storage: null, reason: "Uji alamat" }))
        .toMatchObject({ ok: false, reason: "ip_not_allowed" });
    } finally {
      await h.admin.query(`update vendor_console_settings set ip_enforced = false where id = 1`);
      await h.admin.query(`delete from vendor_ip_allowlist`);
    }
  });

  it("switch on with an empty list denies every address (fail closed)", async () => {
    await h.admin.query(`update vendor_console_settings set ip_enforced = true where id = 1`);
    try {
      for (const ip of [IP, OUTSIDE, ""]) expect(await allowed(ip), ip).toBe(false);
      expect(await readVendorProfile(consoleDb, as(poTok))).toMatchObject({ ok: false, reason: "ip_not_allowed" });
    } finally {
      await h.admin.query(`update vendor_console_settings set ip_enforced = false where id = 1`);
    }
  });

  it("the switch changes only through the platform owner's console write: reason, no self-lockout, logged; never deleted", async () => {
    expect(await setIpEnforcement(consoleDb, as(supTok), true, "Kantor memakai alamat tetap")).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await setIpEnforcement(consoleDb, as(poTok), true, "pendek")).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    // Empty list, or the caller's address not listed: switching on would lock the caller out.
    expect(await setIpEnforcement(consoleDb, as(poTok), true, "Kantor memakai alamat tetap")).toMatchObject({ ok: false, reason: "lockout" });
    await h.admin.query(`insert into vendor_ip_allowlist (cidr, label) values ('192.0.2.0/24', 'Kantor lain')`);
    expect(await setIpEnforcement(consoleDb, as(poTok), true, "Kantor memakai alamat tetap")).toMatchObject({ ok: false, reason: "lockout" });
    expect(await enforced()).toBe(false);
    await h.admin.query(`insert into vendor_ip_allowlist (cidr, label) values ('203.0.113.0/24', 'Kantor vendor')`);
    try {
      expect(await setIpEnforcement(consoleDb, as(poTok), true, "Kantor memakai alamat tetap")).toMatchObject({ ok: true, data: { ipEnforced: true } });
      expect(await enforced()).toBe(true);
      expect(await last()).toMatchObject({ action: "vendor_ip_enforcement", outcome: "success", reason_code: "enabled" });
      expect(await allowed(OUTSIDE)).toBe(false);
      expect(await setIpEnforcement(consoleDb, as(poTok), false, "Kembali ke keputusan DEC-042")).toMatchObject({ ok: true, data: { ipEnforced: false } });
      expect(await last()).toMatchObject({ action: "vendor_ip_enforcement", outcome: "success", reason_code: "disabled" });
      await expect(h.admin.query(`delete from vendor_console_settings`)).rejects.toMatchObject({ code: "42501" });
    } finally {
      await h.admin.query(`update vendor_console_settings set ip_enforced = false where id = 1`);
      await h.admin.query(`delete from vendor_ip_allowlist`);
    }
  });
});

describe("G-28 Profil Vendor writers", () => {
  it("a save replaces a placeholder, clears its mark and writes one change row per field", async () => {
    await h.admin.query(`update vendor_profile set placeholder_fields = array['nib','support_email'] where id = 1`);
    const before = await changes();
    const r = await saveVendorProfile(consoleDb, as(poTok), { fields: { nib: "9876543210123", support_email: "dukungan@vendor-sintetis.test" }, storage: null, reason: "Data dari akta terbaru" });
    expect(r).toMatchObject({ ok: true, data: { changed: 2 } });
    const p = (await h.admin.query(`select nib, support_email, placeholder_fields from vendor_profile where id = 1`)).rows[0];
    expect(p).toMatchObject({ nib: "9876543210123", support_email: "dukungan@vendor-sintetis.test", placeholder_fields: [] });
    expect(await changes()).toBe(before + 2);
    const rows = (await h.admin.query(`select field, actor_account_id, actor_role, reason from vendor_profile_changes order by at desc, field limit 2`)).rows;
    expect(rows.map((x) => [x.field, x.actor_account_id, x.actor_role, x.reason])).toEqual([
      ["nib", PO, "platform_owner", "Data dari akta terbaru"],
      ["support_email", PO, "platform_owner", "Data dari akta terbaru"],
    ]);
    const read = await readVendorProfile(consoleDb, as(poTok));
    if (!read.ok) throw new Error(JSON.stringify(read));
    expect(read.data.profile.placeholderFields).toEqual([]);
  });

  it("storage locations are saved whole and logged once", async () => {
    const before = await changes();
    const storage = ["database", "object_storage", "backups", "logs", "error_tracking"].map((kind) => ({ kind, provider: "Biznet Gio", region: "Jakarta", country: "ID" }));
    expect(await saveVendorProfile(consoleDb, as(poTok), { fields: {}, storage, reason: "Lokasi produksi" })).toMatchObject({ ok: true, data: { changed: 1 } });
    expect((await h.admin.query(`select storage_locations from vendor_profile where id = 1`)).rows[0].storage_locations).toEqual(storage);
    expect(await changes()).toBe(before + 1);
    // The same list again changes nothing.
    expect(await saveVendorProfile(consoleDb, as(poTok), { fields: {}, storage, reason: "Lokasi produksi" })).toMatchObject({ ok: true, data: { changed: 0 } });
  });

  it("bad values, a placeholder marker, an unknown field and another vendor role are refused, logged, and change nothing", async () => {
    const before = await changes();
    const snap = JSON.stringify((await h.admin.query(`select * from vendor_profile where id = 1`)).rows[0]);
    const bad: [Record<string, string>, string][] = [
      [{ nib: "123" }, "invalid_nib"],
      [{ legal_name: "Klinik Tanpa Badan" }, "invalid_legal_name"],
      [{ support_phone: "081234" }, "invalid_support_phone"],
      [{ website: "http://vendor.test" }, "invalid_website"],
      [{ npwp: "[123456789012345]" }, "invalid_npwp"],
    ];
    for (const [fields, reason] of bad) {
      expect(await saveVendorProfile(consoleDb, as(poTok), { fields, storage: null, reason: "Uji isian" }), reason).toMatchObject({ ok: false, reason });
    }
    expect(await saveVendorProfile(consoleDb, as(poTok), { fields: { tax_evidence_ref: "x" } as never, storage: null, reason: "Uji isian" }))
      .toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await saveVendorProfile(consoleDb, as(poTok), { fields: {}, storage: [{ kind: "database", provider: "X", region: "Y", country: "id" }], reason: "Uji" }))
      .toMatchObject({ ok: false, reason: "invalid_storage_locations" });
    for (const tok of [supTok, finTok, audTok]) {
      expect(await saveVendorProfile(consoleDb, as(tok), { fields: { nib: "1111111111111" }, storage: null, reason: "Bukan pemilik" })).toMatchObject({ ok: false, reason: "role_not_held" });
      expect(await setVendorResidencyOpinion(consoleDb, as(tok), { ref: "LO/1", date: "2026-11-01", outcome: "positive", sha256: sha("x"), reason: "Bukan pemilik" }))
        .toMatchObject({ ok: false, reason: "role_not_held" });
    }
    expect(await last()).toMatchObject({ action: "residency_opinion_set", outcome: "denied", reason_code: "role_not_held" });
    expect(await saveVendorProfile(consoleDb, as("no-such-session-token-000000"), { fields: { nib: "1111111111111" }, storage: null, reason: "x" }))
      .toMatchObject({ ok: false, reason: "no_session" });
    expect(await changes()).toBe(before);
    expect(JSON.stringify((await h.admin.query(`select * from vendor_profile where id = 1`)).rows[0])).toBe(snap);
  });

  it("the residency opinion is recorded with its checksum and the old value stays in the change log", async () => {
    const before = await changes();
    const sum = sha("pendapat hukum");
    expect(await setVendorResidencyOpinion(consoleDb, as(poTok), { ref: "LO/2026/011", date: "2026-11-01", outcome: "positive", sha256: sum, reason: "Pendapat tertulis" }))
      .toMatchObject({ ok: true });
    expect((await h.admin.query(`select residency_opinion_ref, residency_opinion_outcome, residency_opinion_checksum, residency_opinion_set_by from vendor_profile`)).rows[0])
      .toEqual({ residency_opinion_ref: "LO/2026/011", residency_opinion_outcome: "positive", residency_opinion_checksum: sum, residency_opinion_set_by: PO });
    expect(await changes()).toBe(before + 1);
    for (const o of [{ date: "2999-01-01" }, { outcome: "maybe" }, { sha256: "abc" }, { ref: "x" }]) {
      expect(await setVendorResidencyOpinion(consoleDb, as(poTok), { ref: "LO/2026/012", date: "2026-11-01", outcome: "positive", sha256: sum, reason: "Uji", ...o }), JSON.stringify(o))
        .toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    }
  });
});

describe("A-19 PR-97 vendor-level evidence", () => {
  const gate = async (t: string) => (await h.admin.query(`select real_patient_gate($1) g`, [t])).rows[0].g as string[];
  const OB = "vendor_processor_agreement_template";

  it("submit → the submitter cannot approve → another platform owner approves → the gate's vendor obligation opens; revoke closes it", async () => {
    const t = await tenant();
    expect(await gate(t)).toContain(`obligation:${OB}`);
    const doc = sha("templat perjanjian");
    expect(await submitVendorEvidence(consoleDb, as(poTok), { obligation: OB, sha256: doc, validUntil: null })).toMatchObject({ ok: true });
    expect(await decideVendorEvidence(consoleDb, as(poTok), { obligation: OB, sha256: doc, decision: "approved", reason: "" }))
      .toMatchObject({ ok: false, code: "ERR_APPROVER_IS_REQUESTER" });
    expect(await gate(t)).toContain(`obligation:${OB}`);
    // MAJOR-2: the decider's own checksum of the document it selected must equal the submitted one; another document is refused.
    expect(await decideVendorEvidence(consoleDb, as(po2Tok), { obligation: OB, sha256: sha("lain"), decision: "approved", reason: "" }))
      .toMatchObject({ ok: false, reason: "stale" });
    expect(await decideVendorEvidence(consoleDb, as(po2Tok), { obligation: OB, sha256: doc, decision: "approved", reason: "" })).toMatchObject({ ok: true });
    expect(await last()).toMatchObject({ action: "evidence_approve", outcome: "success", reason_code: OB });
    expect(await gate(t)).not.toContain(`obligation:${OB}`);
    expect((await h.admin.query(`select state, decided_by from vendor_evidence_items where obligation_key = $1`, [OB])).rows[0]).toEqual({ state: "approved", decided_by: "Pemilik Dua" });
    const read = await readVendorProfile(consoleDb, as(poTok));
    if (!read.ok) throw new Error(JSON.stringify(read));
    expect(read.data.evidence.map((e) => e.obligation).sort()).toEqual(
      ["vendor_meta_business", "vendor_processor_agreement_template", "vendor_pse", "vendor_residency_opinion", "vendor_satusehat_registration"]);
    expect(read.data.evidence.find((e) => e.obligation === OB)).toMatchObject({ state: "approved", mine: true, current: true });

    expect(await decideVendorEvidence(consoleDb, as(poTok), { obligation: OB, sha256: doc, decision: "revoked", reason: "Templat diganti" })).toMatchObject({ ok: true });
    expect(await gate(t)).toContain(`obligation:${OB}`);
  });

  it("a submitted row without its logged submitter (owner-connection insert) cannot be approved from the console", async () => {
    const doc = sha("meta");
    await h.admin.query(`insert into vendor_evidence_items (obligation_key, state, file_sha256) values ('vendor_meta_business', 'submitted', $1)`, [doc]);
    expect(await decideVendorEvidence(consoleDb, as(poTok), { obligation: "vendor_meta_business", sha256: doc, decision: "approved", reason: "" }))
      .toMatchObject({ ok: false, reason: "not_found" });
  });

  it("reject needs a reason; an already decided item is not decided again; other roles are refused", async () => {
    const doc = sha("pse");
    expect(await submitVendorEvidence(consoleDb, as(po2Tok), { obligation: "vendor_pse", sha256: doc, validUntil: "2099-12-31" })).toMatchObject({ ok: true });
    expect(await decideVendorEvidence(consoleDb, as(poTok), { obligation: "vendor_pse", sha256: doc, decision: "rejected", reason: "" })).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await decideVendorEvidence(consoleDb, as(poTok), { obligation: "vendor_pse", sha256: doc, decision: "rejected", reason: "Nomor salah" })).toMatchObject({ ok: true });
    expect(await decideVendorEvidence(consoleDb, as(poTok), { obligation: "vendor_pse", sha256: doc, decision: "approved", reason: "" })).toMatchObject({ ok: false, reason: "already_decided" });
    for (const tok of [supTok, finTok, audTok]) {
      expect(await submitVendorEvidence(consoleDb, as(tok), { obligation: "vendor_pse", sha256: doc, validUntil: null })).toMatchObject({ ok: false, reason: "role_not_held" });
      expect(await decideVendorEvidence(consoleDb, as(tok), { obligation: "vendor_pse", sha256: doc, decision: "approved", reason: "" })).toMatchObject({ ok: false, reason: "role_not_held" });
    }
    // Only vendor obligations; a past validity date is refused.
    expect(await submitVendorEvidence(consoleDb, as(poTok), { obligation: "dpia", sha256: doc, validUntil: null })).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await submitVendorEvidence(consoleDb, as(poTok), { obligation: "vendor_pse", sha256: doc, validUntil: "2000-01-01" })).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
  });

  it("the residency item must carry the profile's opinion checksum, and a storage change makes its approval stale", async () => {
    const OR = "vendor_residency_opinion";
    expect(await submitVendorEvidence(consoleDb, as(poTok), { obligation: OR, sha256: sha("lain"), validUntil: null })).toMatchObject({ ok: false, reason: "checksum_mismatch" });
    const sum = (await h.admin.query(`select residency_opinion_checksum c from vendor_profile`)).rows[0].c as string;
    expect(await submitVendorEvidence(consoleDb, as(poTok), { obligation: OR, sha256: sum, validUntil: null })).toMatchObject({ ok: true });
    // The storage locations change between submission and approval: the approval would cover another configuration.
    const storage = ["database", "object_storage", "backups", "logs", "error_tracking"].map((kind) => ({ kind, provider: "Biznet Gio", region: "Surabaya", country: "ID" }));
    expect(await saveVendorProfile(consoleDb, as(poTok), { fields: {}, storage, reason: "Pindah region" })).toMatchObject({ ok: true });
    expect(await decideVendorEvidence(consoleDb, as(po2Tok), { obligation: OR, sha256: sum, decision: "approved", reason: "" })).toMatchObject({ ok: false, reason: "config_changed" });
    expect(await submitVendorEvidence(consoleDb, as(poTok), { obligation: OR, sha256: sum, validUntil: null })).toMatchObject({ ok: true });
    expect(await decideVendorEvidence(consoleDb, as(po2Tok), { obligation: OR, sha256: sum, decision: "approved", reason: "" })).toMatchObject({ ok: true });
    expect((await h.admin.query(`select vendor_evidence_open($1) o`, [OR])).rows[0].o).toBe(true);
  });
});

describe("G-04 tenant lifecycle maker-checker", () => {
  it("support requests a suspension; the requester cannot approve; a platform owner approves; the executor applies it", async () => {
    const t = await tenant("live");
    expect(await requestLifecycle(consoleDb, as(supTok), t, "suspension", "pendek")).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    const r = await requestLifecycle(consoleDb, as(supTok), t, "suspension", "Tagihan server belum dibayar 60 hari");
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(await requestLifecycle(consoleDb, as(finTok), t, "suspension", "Pengajuan kedua yang sama")).toMatchObject({ ok: false, code: "ERR_IDEMPOTENCY_CONFLICT" });
    // Reactivation is not a step from live; a platform owner may not request a suspension (vendor_request_roles).
    expect(await requestLifecycle(consoleDb, as(poTok), t, "reactivation", "Aktifkan kembali klinik ini")).toMatchObject({ ok: false, reason: "not_a_step" });
    expect(await requestLifecycle(consoleDb, as(poTok), t, "suspension", "Pemilik platform tidak mengajukan")).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await requestLifecycle(consoleDb, as(audTok), t, "exit", "Auditor tidak mengajukan exit")).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await requestLifecycle(consoleDb, as(supTok), t, "closure", "Penutupan bukan dari layar ini")).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });

    // Only a platform owner decides; not support, not finance.
    expect(await decideLifecycle(consoleDb, as(supTok), r.data.id, true, "")).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await decideLifecycle(consoleDb, as(poTok), r.data.id, false, "")).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await decideLifecycle(consoleDb, as(poTok), r.data.id, true, "")).toMatchObject({ ok: true, data: { state: "approved" } });
    expect(await decideLifecycle(consoleDb, as(po2Tok), r.data.id, true, "")).toMatchObject({ ok: false, reason: "already_decided" });
    // Approval alone changes nothing; the executor applies it.
    expect((await h.admin.query(`select lifecycle_state s from tenants_registry where id = $1`, [t])).rows[0].s).toBe("live");
    expect(await applyLifecycleRequest(exec, r.data.id, "suspension", t, "lifecycle-worker")).toBe("suspended");

    const list = await listLifecycle(consoleDb, as(finTok), t);
    if (!list.ok) throw new Error(JSON.stringify(list));
    expect(list.data.rows).toHaveLength(1);
    expect(list.data.rows[0]).toMatchObject({ kind: "suspension", state: "approved", requested_by: "Dukungan Satu", decided_by: "Pemilik Satu", consumed: true, mine: false });
  });

  it("a platform owner requests reactivation and cannot approve it; the requester cancels its own request only", async () => {
    const t = await tenant("suspended");
    const r = await requestLifecycle(consoleDb, as(poTok), t, "reactivation", "Tagihan sudah dilunasi klinik");
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(await decideLifecycle(consoleDb, as(poTok), r.data.id, true, "")).toMatchObject({ ok: false, code: "ERR_APPROVER_IS_REQUESTER" });
    expect(await cancelLifecycle(consoleDb, as(po2Tok), r.data.id)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await cancelLifecycle(consoleDb, as(poTok), r.data.id)).toMatchObject({ ok: true });
    expect((await h.admin.query(`select state from vendor_requests where id = $1`, [r.data.id])).rows[0].state).toBe("cancelled");
  });

  it("the lifecycle list of tenant A never answers tenant B's requests; billing requests are not lifecycle requests", async () => {
    const a = await tenant("live");
    const b = await tenant("live");
    const rb = await requestLifecycle(consoleDb, as(supTok), b, "exit", "Klinik B mengakhiri kontrak");
    if (!rb.ok) throw new Error(JSON.stringify(rb));
    const la = await listLifecycle(consoleDb, as(supTok), a);
    expect(la).toMatchObject({ ok: true, data: { rows: [] } });
    expect(JSON.stringify(la)).not.toContain(rb.data.id);
    // The decide entry point never decides a billing request.
    const fee = (await h.admin.query(`insert into vendor_requests (kind, tenant_id, payload, reason, requested_by, requested_as)
       select 'server_fee_change', $1, '{"amount_rupiah": 100000, "effective_month": "2099-01"}', 'Kenaikan biaya server', id, 'vendor_finance'
         from vendor_staff where account_id = $2 returning id`, [a, FIN])).rows[0].id as string;
    expect(await decideLifecycle(consoleDb, as(poTok), fee, true, "")).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await cancelLifecycle(consoleDb, as(finTok), fee)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
  });
});

describe("G-34 the audit log names the person", () => {
  it("list and export carry actorName; two platform owners show two names", async () => {
    const list = await listVendorActions(consoleDb, as(audTok), { limit: 200 });
    if (!list.ok) throw new Error(JSON.stringify(list));
    const names = new Set(list.data.rows.filter((r) => r.action === "lifecycle_decide" || r.action === "lifecycle_request").map((r) => r.actorName));
    expect(names).toContain("Pemilik Satu");
    expect(names).toContain("Dukungan Satu");
    expect(list.data.rows.find((r) => r.action === "evidence_approve")?.actorName).toBe("Pemilik Dua");
    const exp = await exportVendorActionsCsv(consoleDb, as(poTok));
    if (!exp.ok) throw new Error(JSON.stringify(exp));
    expect(exp.data.csv.startsWith("id,at,actor_name,actor_role,")).toBe(true);
    expect(exp.data.csv).toContain(",Pemilik Dua,platform_owner,");
  });
});

describe("G-03 support list: own sessions and the supportable kinds", () => {
  it("mine marks the opener only; kinds never include the `never` class", async () => {
    const t = await tenant("live");
    const o = await openSession(consoleDb, as(supTok), { tenantId: t, purpose: "Memeriksa pengaturan cabang klinik", scope: ["public.branches"], minutes: 30 });
    if (!o.ok) throw new Error(JSON.stringify(o));
    const mine = await listSessions(consoleDb, as(supTok), t);
    const theirs = await listSessions(consoleDb, as(poTok), t);
    if (!mine.ok || !theirs.ok) throw new Error("list refused");
    expect(mine.data.rows[0]).toMatchObject({ id: o.data.id, mine: true, tenant_name: expect.stringMatching(/^PT Klinik Sintetis/) });
    expect(theirs.data.rows[0]).toMatchObject({ id: o.data.id, mine: false });
    const never = (await h.admin.query(`select table_name from support_object_kinds where support_class = 'never'`)).rows.map((x) => x.table_name as string);
    expect(mine.data.kinds.length).toBeGreaterThan(0);
    for (const k of mine.data.kinds) expect(never, k.table).not.toContain(k.table);
  });
});
