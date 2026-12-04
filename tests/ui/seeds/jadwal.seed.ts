// HYG-AUDIT-61: in-repo seed for tests/ui/jadwal.spec.ts (pnpm ui:run; not part of pnpm test).
// T-045 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic with a WIB
// HYG-AUDIT-60 round 3 copy of /data/tmp/clinic-dashboard/t045-ui/seed.test.ts: deterministic at any time of day. The two upcoming
// appointments sit at fixed WIB times on tomorrow (10.00 and 11.00), not now + 3 h / + 5 h, which fell past midnight in the
// evening; the past one stays an hour ago and seed.json names each one's WIB date (pastDate, laterDate) for the spec.
// branch open every day, an Owner, a FO, a doctor (read-only on Jadwal), a facility head, finance (no
// Jadwal), a consultation room, an active consultation service offered at the branch, the doctor rostered
// all week, and appointments today: one past (for Tidak Datang), two upcoming. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { setHours, setServices, upsertRoom } from "../../../src/modules/org/branches/branches";
import { setWeek } from "../../../src/modules/scheduling/rosters/rosters";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-045 browser check", { timeout: 300_000 }, async () => {
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Cabang Sintetis', 'emkm')`, [t]);
  const br = async (code: string, name: string, tz: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, $4) returning id`, [t, code, name, tz])).rows[0].id as string;
  const kemang = await br("KMG", "Cabang Kemang", "Asia/Jakarta");
  const makassar = await br("MKS", "Cabang Makassar", "Asia/Makassar");
  const people: Record<string, { email: string; staffId: string; acc: string }> = {};
  for (const [key, role, name] of [["owner", "owner", "Owner Sintetis"], ["fo", "fo_cashier", "FO Sintetis"], ["doc1", "doctor", "dr. Ayu Lestari"],
    ["fh", "facility_head", "dr. Penanggung Jawab"], ["fin", "finance", "Keuangan Sintetis"]] as const) {
    const email = `${key}.t045@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner" && role !== "finance") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: kemang }); // Level 2 roles have no branch
    people[key] = { email, staffId, acc: u.id };
  }
  const asOwner = async <R>(fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people.owner.acc, { tenantId: t, actingRole: "owner" }), fn);
  await asOwner((db) => setHours(db, kemang, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
  await asOwner((db) => upsertRoom(db, kemang, { name: "Ruang Konsul 1", kind: "consultation" }));
  const v = await asOwner((db) => publish(db, { kind: "service", code: "KONSUL" }, {
    name: "Konsultasi Dokter", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 150_000, category: "consultation",
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Konsultasi", contraindications: "-", consent_template: "-", delegation: "Dokter",
    aftercare_text: "-", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }],
  } as never, "Layanan baru"));
  const asFh = async <R>(fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people.fh.acc, { tenantId: t, actingRole: "facility_head", activeBranchId: kemang }), fn);
  if (v.approvalId) await asFh((db) => decideApproval(db, v.approvalId!, true));
  await asOwner((db) => setServices(db, kemang, [v.itemId]));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const mon = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  for (const wk of [mon, addDays(mon, 7)]) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(wk, i)).filter((d) => d >= today);
    await asOwner((db) => setWeek(db, kemang, wk, [people.doc1.staffId], days.map((d) => ({ staffId: people.doc1.staffId, date: d, starts: "00:00", ends: "24:00", kind: "work" as const }))));
  }
  // Patients and appointments: one an hour ago (inserted directly; booking refuses the past), two later today.
  const room = (await h.admin.query(`select id from rooms where branch_id = $1`, [kemang])).rows[0].id as string;
  const pts: string[] = [];
  for (const [i, n] of ["Sinta Pasien", "Rudi Pasien", "Maya Pasien", "Budi Baru"].entries()) {
    pts.push((await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Data sintetis', 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`,
      [t, `RM-00000${i + 1}`, n, kemang, people.fo.staffId],
    )).rows[0].id as string);
    await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t, pts[i], `+62812000000${i + 1}`]);
  }
  const q = (d: Date) => new Date(Math.floor(d.getTime() / 900_000) * 900_000);
  const mk = async (pt: string, s0: Date) => {
    const e0 = new Date(s0.getTime() + 30 * 60_000);
    const id = (await h.admin.query(
      `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
       values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $8, 'fo_cashier') returning id`,
      [t, kemang, pt, v.versionId, people.doc1.staffId, s0, e0, people.fo.staffId],
    )).rows[0].id as string;
    for (const [kind, rid] of [["staff", people.doc1.staffId], ["room", room]]) {
      await h.admin.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, $4, $5, $6, $7)`,
        [t, kemang, id, kind, rid, s0, e0]);
    }
    return id;
  };
  await h.admin.query(`alter table appointments disable trigger appointments_guard`);
  const past = await mk(pts[0], q(new Date(Date.now() - 3_600_000))); // an hour ago: Tidak Datang is open (SET-15 lateness ≤ 60 min)
  await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
  const wib = (d: string, hm: string) => new Date(`${d}T${hm}:00+07:00`);
  const laterDate = addDays(today, 1);
  const pastStart = q(new Date(Date.now() - 3_600_000));
  const pastDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(pastStart);
  const later1 = await mk(pts[1], wib(laterDate, "10:00"));
  const later2 = await mk(pts[2], wib(laterDate, "11:00"));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, kemang, makassar, past, later1, later2, pastDate, laterDate, newPatient: pts[3], authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
