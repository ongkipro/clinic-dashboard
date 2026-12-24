// Foto & Bandingkan (HYG-AUDIT-43, PR-32, TEN-1): the photo route /pasien/foto/<id> issues and redeems a view token for one media id
// (media_token_issue / media_token_redeem); the panel actions add a photo to a visit (media_add), hide one (media_remove) and compare two
// (media_compare). As A's doctor, B's photo is not found and every attempt on B is refused; as B's doctor (positive control) all succeed.
// Each run seeds a fresh B patient (clinical_photo consent), open visit and two photos, so removal never consumes earlier state.
// Synthetic bytes only (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { addMedia, compareMedia, issueToken, redeemToken, removeMedia, setMediaArea } from "../../../src/modules/clinical/media/media";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { grantPhotoConsent } from "../../support/photo-consent";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

const accounts = new Map<string, string>();
const branchOf = (env: IsolationEnv, tenantId: string) => (env.victim.tenantId === tenantId ? env.victim.branchId : env.actor.branchId);
async function doctor(env: IsolationEnv, tenantId: string): Promise<string> {
  const known = accounts.get(tenantId);
  if (known) return known;
  // Adding media is new business (tenant_capability existing_appointment): the fixture tenants are set live.
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`doctor.foto.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "dokter foto" });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role: "doctor" });
    await assignBranch(c, { tenantId, staffRoleId: rid, branchId: branchOf(env, tenantId) });
  } finally {
    c.release();
  }
  accounts.set(tenantId, acc);
  return acc;
}
async function as<T>(env: IsolationEnv, tenantId: string, fn: (db: never) => Promise<T>): Promise<T> {
  const ctx = await resolveContext(env.app, await doctor(env, tenantId), { tenantId, actingRole: "doctor", activeBranchId: branchOf(env, tenantId) });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
// A PNG header of a given size with a salt (enough for the sniffers; never a real photo).
function png(w: number, h: number, salt: number): Buffer {
  const b = Buffer.alloc(48);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b.writeUInt32BE(salt, 40);
  return b;
}
let n = 0;
const latest = new Map<string, { file: string }>();
async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  await doctor(env, t);
  const tag = `${t.slice(0, 8)}-${++n}`;
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t, `Pasien Rahasia Foto ${tag}`, env.victim.branchId],
  )).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [t, env.victim.branchId, patient])).rows[0].id as string;
  await grantPhotoConsent(env.owner, t, patient);
  const file = `foto-rahasia-${tag}.png`;
  const a = await as(env, t, (db) => addMedia(db, crypto.randomUUID(), { visitId: visit, kind: "photo", angle: "depan", fileName: file, bytes: png(1200, 1600, n * 2) }));
  const b = await as(env, t, (db) => addMedia(db, crypto.randomUUID(), { visitId: visit, kind: "photo", angle: "depan", fileName: file, bytes: png(1200, 1600, n * 2 + 1) }));
  for (const s of [patient, visit, a.mediaId, b.mediaId, file]) env.victimSecret(s);
  latest.set(t, { file });
  return { patient, visit, a: a.mediaId, b: b.mediaId, file };
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

export default defineCases(
  {
    kind: "route",
    id: "/pasien/foto/[mediaId]#route",
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.file ?? "",
    async run(env) {
      const v = await victim(env);
      return as(env, env.actor.tenantId, async (db) => {
        const t = await issueToken(db, crypto.randomUUID(), v.a, "view", 60);
        return redeemToken(db, t.token, undefined, { thumb: true });
      }).then(
        (s) => ({ status: 200, body: { file: s.fileName, type: s.contentType, bytes: s.bytes.toString("base64") } }),
        (e) => {
          if (e instanceof CommandError) return { status: 404, body: null };
          throw e;
        },
      );
    },
  },
  {
    kind: "action",
    id: "app/(app)/pemeriksaan/_media/area-actions",
    marker: () => "done",
    async run(env) {
      const v = await victim(env);
      const name = await outcome(as(env, env.actor.tenantId, (db) => setMediaArea(db, crypto.randomUUID(), v.a, "face")));
      return { attempts: { name }, body: { name } };
    },
  },
  {
    kind: "action",
    id: "app/(app)/pemeriksaan/_media/actions",
    marker: (env) => latest.get(env.victim.tenantId)?.file ?? "",
    async run(env) {
      const v = await victim(env);
      const upload = await outcome(as(env, env.actor.tenantId, (db) => addMedia(db, crypto.randomUUID(), { visitId: v.visit, kind: "photo", angle: "samping", fileName: "lintas.png", bytes: png(800, 600, 9_000 + n) })));
      const compare = await as(env, env.actor.tenantId, (db) => compareMedia(db, v.a, v.b)).then((r) => ({ code: "done", file: r.earlier.id ? v.file : null }), (e) => {
        if (e instanceof CommandError) return { code: e.code, file: null };
        throw e;
      });
      const remove = await outcome(as(env, env.actor.tenantId, (db) => removeMedia(db, crypto.randomUUID(), v.b, "Uji isolasi")));
      return { attempts: { upload, compare: compare.code, remove }, body: { upload, compare, remove } };
    },
  },
);
