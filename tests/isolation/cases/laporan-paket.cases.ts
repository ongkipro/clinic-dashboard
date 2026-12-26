// Laporan Paket (PF-8, 0544): the page and its download. Each run sells B one package under B's own name; A's owner reads his own packages and never sees it.
import { issueKasirInvoice, openKasirInvoice } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { setPackageContents } from "../../../src/modules/packages/packages";
import { packageReport } from "../../../src/modules/reporting/packages";
import { asStaff } from "../as-staff";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
type CaseRole = "owner" | "facility_head" | "fo_cashier";
const accOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const known = accOf.get(`${tenantId}:${role}`);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.lappaket.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Laporan ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role !== "owner") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally { c.release(); }
  accOf.set(`${tenantId}:${role}`, acc);
  return acc;
}
const as = asStaff(member);
let n = 0;
const marker = (env: IsolationEnv) => `Paket Rahasia Laporan ${env.victim.tenantId}`;
async function sold(env: IsolationEnv) {
  const { tenantId: t, branchId: b } = env.victim, k = () => crypto.randomUUID(), code = `${t.slice(0, 6).toUpperCase()}${++n}`;
  const svc = await as(env, t, b, "owner", (db) => publish(db, { kind: "service", code: `LPS-${code}` }, {
    name: "Layanan Laporan", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Baru"));
  if (svc.approvalId) await as(env, t, b, "facility_head", (db) => (db as unknown as { query: (s: string, a: unknown[]) => Promise<unknown> }).query(`select approval_decide($1, true, null)`, [svc.approvalId]));
  const pk = await as(env, t, b, "owner", (db) => publish(db, { kind: "package", code: `LPP-${code}` }, { name: marker(env), tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 200_000 } as never, "Baru"));
  await as(env, t, b, "owner", (db) => setPackageContents(db, k(), pk.versionId, [{ serviceItemId: svc.itemId, count: 2 }]));
  const patient = (await env.owner.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
    values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Uji', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2,
            (select id from staff where tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t, b])).rows[0].id as string;
  const { invoiceId } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { patientId: patient }));
  await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: pk.itemId, quantity: 1 }]));
  if (!JSON.stringify(await as(env, t, b, "owner", (db) => packageReport(db, null))).includes(marker(env))) throw new Error("the clinic itself does not see its package");
  return { status: 200, body: JSON.parse(JSON.stringify(await as(env, env.actor.tenantId, env.actor.branchId, "owner", (db) => packageReport(db, null)))) };
}
export default defineCases(
  { kind: "route", id: "/laporan/paket", expect: "filtered", marker, run: sold as never },
  { kind: "route", id: "/laporan/paket/unduh#route", expect: "filtered", marker, run: sold as never },
);
