// HYG-AUDIT-61: in-repo seed for tests/ui/keluhan.spec.ts (pnpm ui:run; not part of pnpm test).
// T-057 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, one WIB branch with
// a doctor, a nurse, a therapist, a manager, an FO and a facility head. Today: "Sari Bengkak" (visit, no task yet),
// "Rina Gatal" with an open klinis task flagged by the FO (merah), "Dewi Tunggu" with an open layanan task
// (waktu_tunggu) flagged by the FO, and "Tari Lama" with an overdue klinis task (escalates on read). Writes
// $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { flagComplaint } from "../../../src/modules/clinical/complaints/complaints";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-057 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  ownerPool.on("error", () => {});
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Keluhan Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fh", "facility_head", "dr. Kepala"], ["doc", "doctor", "dr. Ayu"], ["nur", "nurse", "Rani (Perawat)"],
    ["th", "therapist", "Tia (Terapis)"], ["mgr", "manager", "Budi (Manajer)"], ["fo", "fo_cashier", "Dina (FO)"]] as const) {
    const email = `${key}.t057@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b }), fn);
  const k = () => crypto.randomUUID();
  let n = 0;
  const patient = async (name: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, $3, '1990-05-01', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $4, $7, 'fo_cashier') returning id`,
      [t, `RM-${String(++n).padStart(6, "0")}`, name, b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), people.fo.staffId])).rows[0].id as string;
  };
  const visit = async (p: string) => (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, p, people.fo.staffId])).rows[0].id as string;
  const sariP = await patient("Sari Bengkak");
  const sari = await visit(sariP);
  const rinaP = await patient("Rina Gatal");
  const rina = await visit(rinaP);
  const dewiP = await patient("Dewi Tunggu");
  const dewi = await visit(dewiP);
  const tariP = await patient("Tari Lama");
  const tari = await visit(tariP);
  const rinaT = (await as("fo", (db) => flagComplaint(db, k(), { patientId: rinaP, visitId: rina, kind: "klinis", source: "visit_note", triage: "merah", summary: "Gatal dan kemerahan di pipi setelah peeling" }))).taskId;
  const dewiT = (await as("fo", (db) => flagComplaint(db, k(), { patientId: dewiP, visitId: dewi, kind: "layanan", source: "visit_note", category: "waktu_tunggu", summary: "Menunggu 90 menit di ruang tunggu" }))).taskId;
  const tariT = (await as("nur", (db) => flagComplaint(db, k(), { patientId: tariP, visitId: tari, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Nyeri di area suntikan sejak kemarin" }))).taskId;
  await h.admin.query(`update complaint_tasks set due_at = created_at + interval '1 millisecond' where id = $1`, [tariT]);
  // One follow-up call for today (0258), as a confirmed "telepon" day plans it.
  const lia = await visit(await patient("Lia Telepon"));
  const call = (await h.admin.query(`insert into followup_calls (tenant_id, branch_id, visit_id, first_due_on, due_on) values ($1, $2, $3, (now() at time zone 'Asia/Jakarta')::date, (now() at time zone 'Asia/Jakarta')::date) returning id`, [t, b, lia])).rows[0].id as string;
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branch: b, visits: { sari, rina, dewi, tari }, tasks: { rina: rinaT, dewi: dewiT, tari: tariT }, call, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
