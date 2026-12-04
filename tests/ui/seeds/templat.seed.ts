// HYG-AUDIT-61: in-repo seed for tests/ui/templat.spec.ts (pnpm ui:run; not part of pnpm test).
// HYG-AUDIT-2 copy of /data/tmp/clinic-dashboard/t058-ui/seed.test.ts: signLetter now verifies a real StepUp, so the seed uses the Vitest-only stepUpTestSeam().
// T-058 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, one WIB branch: an
// admin pusat, a facility head, a doctor (SIP verified) and an FO. A letter template (surat keterangan) and a
// receipt template by the admin pusat. Today: "Sari Surat" (visit, no letter), "Rina Draf" with a draft letter by the
// doctor, "Dewi Tertanda" with a signed letter (signed through signLetter with the step-up proof, as the clinical
// signing UI will). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth, stepUpTestSeam } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { createLetter, saveTemplate, signLetter } from "../../../src/modules/documents/documents";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

const LETTER = "{{klinik.nama}}\nSURAT KETERANGAN\nTanggal {{tanggal}}\nMenerangkan bahwa {{pasien.nama}} ({{pasien.no_rm}}) telah diperiksa dan memerlukan istirahat.\n\n{{dokter.nama}}\nSIP {{dokter.sip}}";
const RECEIPT = "{{klinik.nama}}\n{{cabang.alamat}}\nNPWP {{klinik.npwp}}\nNo {{struk.nomor}} · {{tanggal}}\n{{struk.baris}}\nTotal {{struk.total}}";

it("seeds the T-058 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Surat Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["ap", "admin_pusat", "Andi (Admin Pusat)"], ["fh", "facility_head", "dr. Kepala"],
    ["doc", "doctor", "dr. Ayu"], ["fo", "fo_cashier", "Dina (FO)"]] as const) {
    const email = `${key}.t058@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner" && role !== "admin_pusat") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id, role };
  }
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [people.doc.acc]);
  for (const [kind, num, br] of [["str", "STR-AYU-1", null], ["sip", "SIP-AYU-2026", b]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
      [t, people.doc.staffId, kind, num, br, kind === "sip" ? "2099-12-31" : null, people.own.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, people.fh.staffId]);
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role,
      activeBranchId: people[key].role === "owner" || people[key].role === "admin_pusat" ? undefined : b }), fn);
  const k = () => crypto.randomUUID();
  const letter = await as("ap", (db) => saveTemplate(db, k(), null, { kind: "letter", letterType: "surat_keterangan", name: "Surat Keterangan Istirahat", body: LETTER, paper: "a4" }));
  const receipt = await as("ap", (db) => saveTemplate(db, k(), null, { kind: "receipt", name: "Struk Kasir 80 mm", body: RECEIPT, paper: "80mm" }));
  let n = 0;
  const patient = async (name: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, $3, '1990-05-01', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $4, $7, 'fo_cashier') returning id`,
      [t, `RM-${String(++n).padStart(6, "0")}`, name, b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), people.fo.staffId])).rows[0].id as string;
  };
  const visit = async (p: string) => (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, p, people.fo.staffId])).rows[0].id as string;
  const sari = await visit(await patient("Sari Surat"));
  const rina = await visit(await patient("Rina Draf"));
  const dewi = await visit(await patient("Dewi Tertanda"));
  const draft = (await as("doc", (db) => createLetter(db, k(), rina, letter.versionId))).letterId;
  const signed = (await as("doc", (db) => createLetter(db, k(), dewi, letter.versionId))).letterId;
  await as("doc", (db) => signLetter(db, k(), signed, stepUpTestSeam()));
  // Cleared again: the browser sign-in enrols the doctor's authenticator like every TOTP role.
  await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [people.doc.acc]);
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branch: b, visits: { sari, rina, dewi },
    letters: { draft, signed }, templates: { letter: letter.templateId, receipt: receipt.templateId }, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
