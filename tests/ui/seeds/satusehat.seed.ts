// HYG-AUDIT-61: in-repo seed for tests/ui/satusehat.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 8 copy of /data/tmp/clinic-dashboard/t102-ui/seed.test.ts: signRecord now verifies a real step-up, so the seed uses stepUpForTests().
// T-102 increment 3 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic with two branches (Kemang with a
// SATUSEHAT organization id and an active credential; Bintaro without one — the blocked state). People: owner, Admin Pusat, manager,
// facility head, records officer, two doctors, a nurse (no access), a therapist with a finished not-found NIK lookup. Kemang: one rejected visit (4xx with a provider answer), one patient
// without NIK (identity review), one visit with no room, one confirmed visit; a service without an ICD-9 CM map; a nurse without an IHS
// number. The mock port runs in-process here only (never the server; no network). Writes $UI_OUT/seed.json.
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { encryptField } from "../../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { openExam, saveExam } from "../../../src/modules/clinical/exam/exam";
import { stepUpForTests } from "../../support/step-up";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { mockSatusehatPort } from "../../../src/modules/integrations/satusehat/mock";
import { linkPractitioner, requestPractitionerLookup, runSatusehatSync, setCredentials } from "../../../src/modules/integrations/satusehat/satusehat";
import { ensureWabaTenantKeys } from "../../../src/modules/messaging/waba/waba";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { IDENTITY_PURPOSE } from "../../../src/modules/patients/patients";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-102 increment 3 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const kek = Buffer.from(readFileSync(process.env.KEK_FILE!, "utf8").split("\n")[0].split(":")[1], "base64");
  const ring = { current: 1, keys: new Map([[1, kek]]) };
  setKekRingForTests(ring);
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 3 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool: pg.Pool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik SATUSEHAT Sintetis', 'emkm')`, [t]);
  const br = async (c: string, n: string, org: string | null) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address, satusehat_org_id)
    values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji 1', $4) returning id`, [t, c, n, org])).rows[0].id as string;
  const org = "10000123";
  const b1 = await br("KMG", "Cabang Kemang", org);
  const b2 = await br("BTR", "Cabang Bintaro", null);
  const WIDE = ["owner", "admin_pusat"];
  const people: Record<string, { email: string; staffId: string; acc: string; role: string; branch?: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["ap", "admin_pusat", "Andi Admin Pusat"], ["mgr", "manager", "Maya Manajer"],
    ["fh", "facility_head", "dr. Penanggung Jawab"], ["ro", "records_officer", "Rudi Rekam Medis"], ["doc", "doctor", "dr. Sinta"], ["doc2", "doctor", "dr. Bima"],
    ["nur", "nurse", "Ners Dita"], ["rin", "therapist", "Terapis Rina"]] as const) {
    const email = `${key}.t102@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role, branch: WIDE.includes(role) ? undefined : b1 };
  }
  // the seeding doctors sign (record_sign needs an enrolled factor); the browser run signs in as other roles, who enrol there
  for (const key of ["doc", "doc2"]) await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [people[key].acc]);
  for (const key of ["doc", "doc2"]) {
    for (const [kind, b] of [["str", null], ["sip", b1]] as const) {
      const id = (await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
         values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
        [t, people[key].staffId, kind, `UI-${key}-${kind}`, b, b ? "2099-12-31" : null, people.own.staffId])).rows[0].id as string;
      await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, people.fh.staffId]);
    }
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].branch }), fn);
  const k = () => crypto.randomUUID();
  const room = (await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind, satusehat_location_id) values ($1, $2, 'Ruang Periksa 1', 'consultation', 'loc-kmg-0001') returning id`,
    [t, b1])).rows[0].id as string;
  await as("own", (db) => setCredentials(db, k(), { branchId: b1, environment: "sandbox", organizationId: org, clientId: "client-kemang", clientSecret: "rahasia-sintetis-kemang" }));
  await as("own", (db) => linkPractitioner(db, k(), { staffId: people.doc.staffId, ihs: "N10000001" }));
  await as("own", (db) => linkPractitioner(db, k(), { staffId: people.doc2.staffId, ihs: "N10000002" }));
  await h.admin.query(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', 'LSR-01', $2)`, [t, people.own.staffId]);
  const keys = await as("own", (db) => ensureWabaTenantKeys(db, ring, t));
  const port = mockSatusehatPort();
  let seq = 0;
  const patient = async (name: string, nik: string | null) => (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc,
      identity_bidx, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
    values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-06-15', 'female', $3, $4, $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $7, $8, 'fo_cashier')
    returning id`, [t, name, nik ? "nik" : "newborn_via_guardian", nik ? encryptField(ring, keys, IDENTITY_PURPOSE, nik) : null,
      nik ? `bidx${String(++seq).padStart(39, "0")}` : null, nik ? null : "Fixture sintetis", b1, people.own.staffId])).rows[0].id as string;
  const signed = async (doc: string, pt: string, withRoom: boolean) => {
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '2 hours') returning id`,
      [t, b1, pt, people.own.staffId])).rows[0].id as string;
    const tk = (await h.admin.query(`insert into queue_tickets (tenant_id, branch_id, queue_date, seq, prefix, visit_id) values ($1, $2, current_date, $3, 'S', $4) returning id`,
      [t, b1, ++seq, v])).rows[0].id as string;
    if (withRoom) await h.admin.query(`update queue_tickets set state = 'called', called_at = now(), called_by = $2, room_id = $3 where id = $1`, [tk, people.own.staffId, room]);
    const { examId } = await as(doc, (db) => openExam(db, k(), v));
    await as(doc, (db) => saveExam(db, k(), examId, { assessment: "Akne", icd10_codes: ["L70.0"], vitals: { nadi: 80 } }));
    await as(doc, (db) => signRecord(db, k(), examId, stepUpForTests()));
    await h.admin.query(`update visits set closed_at = now() - interval '1 minute', closed_by = checked_in_by where id = $1`, [v]);
    return v;
  };
  const nik = () => `3174${String(100000000000 + ++seq).padStart(12, "0")}`;
  const n1 = nik(); const p1 = await patient("Siti Rahma", n1);
  port.patients.set(n1, [{ ihs: "P10000001", name: "Siti Rahma", birthDate: "1990-06-15", gender: "female" }]);
  const rejected = await signed("doc", p1, true);
  port.next("create", { kind: "http_4xx", code: "invalid", path: "Encounter.period" });
  await runSatusehatSync(appPool, { port });
  const review = await signed("doc2", await patient("Bayi Sintetis", null), true);
  const n3 = nik(); const p3 = await patient("Ani Wijaya", n3);
  port.patients.set(n3, [{ ihs: "P10000003", name: "Ani Wijaya", birthDate: "1990-06-15", gender: "female" }]);
  const noRoom = await signed("doc2", p3, false);
  const n4 = nik(); const p4 = await patient("Dewi Lestari", n4);
  port.patients.set(n4, [{ ihs: "P10000004", name: "Dewi Lestari", birthDate: "1990-06-15", gender: "female" }]);
  const confirmed = await signed("doc", p4, true);
  // HYG-AUDIT-70: an earlier TD-31 NIK lookup for the therapist, finished by the sync below through the mock port (which knows no
  // practitioner for it): not_found, the outcome words the spec reads on her card. Synthetic NIK.
  await as("fh", (db) => requestPractitionerLookup(db, k(), { staffId: people.rin.staffId, branchId: b1, nik: nik() }));
  for (const m of [1, 2, 3]) await runSatusehatSync(appPool, { port, now: new Date(Date.now() + m * 60_000) });
  // review r1 (Sol 13649c04): exceptions Kirim Ulang cannot repair (worker stand-ins: the database owner inserts what the worker would)
  for (const [type, reason] of [["Procedure", "duplicate_remote"], ["MedicationRequest", "organization_changed"]] as const) {
    await h.admin.query(`insert into satusehat_links (tenant_id, branch_id, environment, visit_id, fhir_type, local_key, organization_id, current_revision, status, status_reason)
      values ($1, $2, 'sandbox', $3, $4, $5, $6, 1, 'exception', $7)`, [t, b1, confirmed, type, `ui:${type}`, org, reason]);
  }
  // the browser run enrols every TOTP role itself (no factor secret exists for the seeding doctors)
  for (const key of ["doc", "doc2"]) await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [people[key].acc]);
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, room, visits: { rejected, review, noRoom, confirmed },
    patients: { review: "Bayi Sintetis" }, authUrl, appUrl, db: h.dbName }));
  setKekRingForTests(undefined);
  await pool.end();
  await appPool.end();
});
