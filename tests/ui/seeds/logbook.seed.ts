// HYG-AUDIT-61: in-repo seed for tests/ui/logbook.spec.ts (pnpm ui:run; not part of pnpm test).
// T-068 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, two branches: a manager, a
// nurse, a facility head (branch 1), an owner. Branch 1 has a treatment room and two devices; the laser's calibration
// schedule is past its due date (the due scan raised the manager's alert: scenario PR-82); one sterilization entry; one
// incident reported by the nurse; a patient with a visit today. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { recordEntry, reportIncident, runDueScan, setSchedule } from "../../../src/modules/safety/safety";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-068 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool: pg.Pool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Logbook Sintetis', 'emkm')`, [t]);
  const br = async (c: string, n: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [t, c, n])).rows[0].id as string;
  const b1 = await br("KMG", "Cabang Kemang");
  const b2 = await br("BSD", "Cabang BSD");
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["mgr", "manager", "Budi Manajer"], ["nur", "nurse", "Sinta Perawat"],
    ["fh", "facility_head", "dr. Ratna PJ"]] as const) {
    const email = `${key}.t068@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  const plus = (d: number) => { const x = new Date(`${today}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
  await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Tindakan 1', 'treatment')`, [t, b1]);
  const dev = async (type: string, label: string) => (await h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, $3, $4) returning id`, [t, b1, type, label])).rows[0].id as string;
  const laser = await dev("laser", "Laser Pico Kemang");
  await dev("ipl", "IPL Kemang");
  const { scheduleId } = await as("mgr", (db) => setSchedule(db, k(), b1, { deviceId: laser, kind: "calibration", intervalDays: 180, nextDueOn: plus(-1) }));
  await runDueScan(appPool, today);
  await as("nur", (db) => recordEntry(db, k(), b1, { kind: "sterilization", performedOn: today, method: "autoclave", items: "Set tindakan laser 1–3", passed: true, cycleNo: "AC-101" }));
  const patient = crypto.randomUUID().replace(/-/g, "");
  const pid = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-0000000068001', 'Dewi Lestari', '1992-04-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $5, 'fo_cashier') returning id`,
    [t, b1, `v1.1.${patient}.${patient}.${patient}`, (patient + patient).slice(0, 43), people.mgr.staffId])).rows[0].id as string;
  await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4)`, [t, b1, pid, people.mgr.staffId]);
  const { incidentId } = await as("nur", (db) => reportIncident(db, k(), b1, { classification: "knc", occurredAt: new Date(Date.now() - 7_200_000).toISOString(),
    summary: "Label serum hampir tertukar saat persiapan", immediateResponse: "Dicek ulang sebelum dipakai" }));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, laser, scheduleId, incidentId, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
