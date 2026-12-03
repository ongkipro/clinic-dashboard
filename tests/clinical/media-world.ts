// Shared synthetic world for the wave-9 photo tests (HYG-AUDIT-43): tiny image headers (enough for the sniffers, never a real photo),
// a live tenant with two branches, staff by role, a patient (with the clinical_photo consent unless asked otherwise) and an open visit. Synthetic data only (MIG-2).
import pg from "pg";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { grantPhotoConsent } from "../support/photo-consent";

export function png(w: number, hgt: number, salt = 0): Buffer {
  const b = Buffer.alloc(40 + salt);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(hgt, 20);
  return b;
}
export const pdf = (s = "x") => Buffer.from(`%PDF-1.4\n% dokumen sintetis ${s}\n%%EOF\n`, "latin1");
// RIFF container around one chunk (padded to even), optionally with trailing filler bytes inside the RIFF (a bigger "photo").
function riff(fourcc: string, data: Buffer, filler = 0): Buffer {
  const chunk = Buffer.alloc(8 + data.length + (data.length % 2));
  chunk.write(fourcc, 0, "latin1");
  chunk.writeUInt32LE(data.length, 4);
  data.copy(chunk, 8);
  const body = Buffer.concat([Buffer.from("WEBP", "latin1"), chunk, Buffer.alloc(filler)]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
export function webpLossy(w: number, h: number, filler = 0): Buffer {
  const d = Buffer.alloc(10);
  d.set([0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a]); // key frame tag (bit 0 = 0), start code
  d.writeUInt16LE(w, 6);
  d.writeUInt16LE(h, 8);
  return riff("VP8 ", d, filler);
}
export function webpLossless(w: number, h: number): Buffer {
  const d = Buffer.alloc(5);
  d[0] = 0x2f;
  d.writeUInt32LE(((w - 1) | ((h - 1) << 14)) >>> 0, 1);
  return riff("VP8L", d);
}
export function webpExtended(w: number, h: number): Buffer {
  const d = Buffer.alloc(10);
  d.writeUIntLE(w - 1, 4, 3);
  d.writeUIntLE(h - 1, 7, 3);
  return riff("VP8X", d);
}

export type T = { tenantId: string; b1: string; b2: string };
export type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

export type World = Awaited<ReturnType<typeof world>>;
export async function world() {
  process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)
  const h: Harness = await createHarness();
  const app: pg.Pool = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  const owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  let n = 0;
  async function tenant(): Promise<T> {
    const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Foto Sintetis', 'emkm')`, [tenantId]);
    const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
    return { tenantId, b1: await br("F1"), b2: await br("F2") };
  }
  async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`foto${++n}.${Date.now()}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Foto ${n}` });
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    const bs = TENANT_WIDE.includes(role) ? [] : branches.length ? branches : [t.b1];
    for (const b of bs) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
    return { acc, staffId, tenantId: t.tenantId, role, branch: bs[0] };
  }
  const context = async (p: P, branch?: string) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: branch ?? p.branch });
  const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, branch?: string) => withTenantContext(app, await context(p, branch), fn);
  // `consent`: the clinical_photo consent (0164: media_add refuses a photo without it).
  async function patient(t: T, name = "Pasien Foto", consent = true): Promise<string> {
    const id = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3,
              (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`,
      [t.tenantId, name, t.b1],
    )).rows[0].id as string;
    if (consent) await grantPhotoConsent(h.admin, t.tenantId, id);
    return id;
  }
  async function visit(t: T, patientId: string, branch = t.b1): Promise<string> {
    return (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at)
       values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1), now()) returning id`,
      [t.tenantId, branch, patientId],
    )).rows[0].id as string;
  }
  const audits = async (id: string) => (await h.admin.query(`select action, outcome, reason_code from audit_events where object_id = $1 order by seq`, [id])).rows as { action: string; outcome: string; reason_code: string }[];
  async function close() {
    await app.end();
    await owner.end();
    await h.close();
  }
  return { h, app, tenant, person, context, as, patient, visit, audits, close };
}
