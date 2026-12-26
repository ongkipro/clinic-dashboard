// DEL-2 cross-tenant negative cases for T-128 opening-data import (PR-85, DATA-58).
// Covers: /pasien/impor (route), app/(app)/pasien/impor/actions (action), modules/import/dry-run.export (export).
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { withTenantContext } from "../../../src/db/rls/context";
import type { Json } from "../../../src/lib/command";
import {
  applyApproved,
  approveImportBatch,
  dryRunValidateImport,
  stageForApproval,
  formatDryRunReconciliationCsv,
  listImportBatches,
  rollbackImportBatch,
} from "../../../src/modules/import";
import { assignRole, createMembership } from "../../../src/modules/org/identity";
import { testPool } from "../../rls/harness";
import { leavesAlone } from "../as-staff";
import { defineCases, type IsolationEnv } from "../case";

const asJson = (v: unknown): Json => JSON.parse(JSON.stringify(v)) as Json;
const owners = new Map<string, string>();
const victimBatches = new Map<string, { batchId: string; manifestSha: string }>();

async function ensureImportOwner(env: IsolationEnv, tenantId: string): Promise<string> {
  const cached = owners.get(tenantId);
  if (cached) return cached;
  const existing = (
    await env.owner.query<{ staff_id: string }>(
      `select s.id as staff_id
         from staff s
         join staff_roles sr on sr.tenant_id = s.tenant_id and sr.staff_id = s.id and sr.role = 'owner'
        where s.tenant_id = $1 limit 1`,
      [tenantId],
    )
  ).rows[0];
  if (existing) {
    owners.set(tenantId, existing.staff_id);
    return existing.staff_id;
  }
  const acc = (
    await env.owner.query<{ id: string }>(
      `insert into auth_user (name, email, two_factor_enabled) values ('Owner Impor', $1, true) returning id`,
      [`owner-impor-${tenantId}@iso.test`],
    )
  ).rows[0].id;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Owner Impor" });
  const c = await env.owner.connect();
  try {
    await assignRole(c, { tenantId, staffId, role: "owner" });
  } finally {
    c.release();
  }
  owners.set(tenantId, staffId);
  return staffId;
}

async function asImportOwner<R>(env: IsolationEnv, tenantId: string, fn: (db: pg.ClientBase) => Promise<R>): Promise<R> {
  const staffId = await ensureImportOwner(env, tenantId);
  return withTenantContext(env.app, { tenantId, staffId, roles: ["owner"], allowedBranchIds: "*" }, fn);
}

async function ensureVictimBatch(env: IsolationEnv): Promise<{ batchId: string; manifestSha: string }> {
  const cached = victimBatches.get(env.victim.tenantId);
  if (cached) return cached;
  const staffId = await ensureImportOwner(env, env.victim.tenantId);
  const manifestSha = createHash("sha256").update(`victim-import-${env.victim.tenantId}`).digest("hex");
  const { rows } = await env.owner.query<{ id: string }>(
    `insert into public.import_batches
      (tenant_id, source_system, cutover_date, state, row_count, validation_revision, validated_manifest_sha256, summary_json, staged_by, purge_after)
     values ($1, 'legacy_victim', '2026-11-25', 'validated', 1, 1, $2, '{"totalRows":1}'::jsonb, $3, clock_timestamp() + interval '7 days')
     returning id`,
    [env.victim.tenantId, manifestSha, staffId],
  );
  const entry = { batchId: rows[0].id, manifestSha };
  victimBatches.set(env.victim.tenantId, entry);
  return entry;
}

// HYG-AUDIT-2 C-28: the Owner UI stages and applies through a clinic_executor pool. The isolation env has no executor
// login, so the seeding (superuser) connection acts as clinic_executor via the startup role (same privileges, RLS and
// definer checks as an executor login; the executor-path test covers a real executor login).
let execPool: pg.Pool | undefined;
function executor(env: IsolationEnv): pg.Pool {
  const { connectionString } = (env.owner as unknown as { options: { connectionString: string } }).options;
  if (!execPool) {
    // HYG-015: testPool listens for the error the harness's DROP DATABASE at the end of the file raises.
    execPool = testPool({ connectionString, options: "-c role=clinic_executor", max: 1, allowExitOnIdle: true, idleTimeoutMillis: 500 });
  }
  return execPool;
}
const importEnv = { ...process.env, DEPLOY_ENV: "local" };
const stageInput = (tag: string) => ({
  sourceSystem: "legacy_isolasi",
  cutoverDate: "2026-11-25",
  patients: [{ externalId: `ISO-${tag}`, fullName: "Pasien Sintetis Isolasi", birthDate: "1990-01-01", sex: "female", branchCode: "CAB01" }],
  packages: [],
  balances: [],
  receivables: [],
  bookingDps: [],
});
const stage = async (env: IsolationEnv, tenantId: string, branchId: string, actorStaffId: string, dek = randomBytes(32)) =>
  stageForApproval(executor(env), {
    tenantId, actorStaffId, tenantHmacKey: randomBytes(32), dek, dekVersion: 1,
    branchIdByCode: new Map([["CAB01", branchId]]), input: stageInput(crypto.randomUUID().slice(0, 8)) as never, env: importEnv,
  });
// A fresh approved batch of B for every run (the positive control applies it).
async function victimApproved(env: IsolationEnv) {
  const t = env.victim.tenantId;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t]);
  const dek = randomBytes(32);
  const staged = await stage(env, t, env.victim.branchId, await ensureImportOwner(env, t), dek);
  await asImportOwner(env, t, (db) => approveImportBatch(db, staged.batchId, staged.validationRevision, staged.validatedManifestSha256, importEnv));
  env.victimSecret(staged.batchId);
  env.victimSecret(staged.validatedManifestSha256);
  return { ...staged, dek };
}
// HYG-AUDIT-5 (W4 import lane): B's owner staged one batch with a command key (once per victim). Staging the same file with that
// key into the caller's own tenant replays B's batch only for B itself; any other tenant gets its own new batch and never B's id.
const keyed = new Map<string, { key: string; hmac: Buffer; dek: Buffer; tag: string; batchId: string }>();
async function victimKeyed(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const known = keyed.get(t);
  if (known) return known;
  const k = { key: crypto.randomUUID(), hmac: randomBytes(32), dek: randomBytes(32), tag: crypto.randomUUID().slice(0, 8), batchId: "" };
  k.batchId = (await stageKeyed(env, t, env.victim.branchId, await ensureImportOwner(env, t), k)).batchId;
  env.victimSecret(k.batchId);
  keyed.set(t, k);
  return k;
}
const stageKeyed = (env: IsolationEnv, tenantId: string, branchId: string, actorStaffId: string, k: { key: string; hmac: Buffer; dek: Buffer; tag: string }) =>
  stageForApproval(executor(env), {
    tenantId, actorStaffId, tenantHmacKey: k.hmac, dek: k.dek, dekVersion: 1, branchIdByCode: new Map([["CAB01", branchId]]),
    input: stageInput(k.tag) as never, commandKey: k.key, env: importEnv,
  });
const execOutcome = (p: Promise<unknown>) => p.then(() => "done", (e) => {
  const m = /^(ERR_[A-Z_]+)/.exec((e as Error).message ?? "");
  return m ? m[1] : Promise.reject(e);
});

export default defineCases(
  {
    kind: "route",
    id: "/pasien/impor",
    expect: "filtered",
    marker: (env) => createHash("sha256").update(`victim-import-${env.victim.tenantId}`).digest("hex"),
    async run(env) {
      const vb = await ensureVictimBatch(env);
      env.victimSecret(vb.manifestSha);
      const list = await asImportOwner(env, env.actor.tenantId, (db) => listImportBatches(db));
      return { status: 200, body: asJson(list) };
    },
  },
  {
    kind: "action",
    id: "app/(app)/pasien/impor/actions",
    marker: (env) => createHash("sha256").update(`victim-import-${env.victim.tenantId}`).digest("hex"),
    async run(env) {
      const vb = await ensureVictimBatch(env);
      let approve: string;
      let res: unknown = null;
      try {
        res = await asImportOwner(env, env.actor.tenantId, (db) =>
          approveImportBatch(db, vb.batchId, 1, vb.manifestSha, { ...process.env, DEPLOY_ENV: "local" }),
        );
        approve = "done";
      } catch (e) {
        const msg = e instanceof Error ? e.message : "";
        approve = msg.includes("ERR_NOT_FOUND") ? "ERR_NOT_FOUND" : "ERR_CONFLICT";
      }
      // HYG-AUDIT-2 C-28 (stageImportBatchAction, applyImportBatchAction over the executor): the caller's owner staging
      // into B's tenant is refused (_import_executor_owner); applying B's approved batch under the caller's own tenant
      // is refused and the batch stays approved. As B both succeed.
      const actorOwner = await ensureImportOwner(env, env.actor.tenantId);
      await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [env.actor.tenantId]);
      const approved = await victimApproved(env);
      const vk = await victimKeyed(env);
      // Batalkan Impor: a batch of B that B itself applied, so that only the clinic can refuse the rollback.
      const appliedB = await victimApproved(env);
      await applyApproved(executor(env), {
        tenantId: env.victim.tenantId, actorStaffId: await ensureImportOwner(env, env.victim.tenantId), batchId: appliedB.batchId, validationRevision: appliedB.validationRevision,
        manifestSha256: appliedB.validatedManifestSha256, dek: appliedB.dek, env: importEnv,
      });
      // PF-3: a later file names a patient of an earlier import by its hash; B's patient is known to B only.
      const hash = (await env.owner.query(`select source_key_hash as h from source_id_map where tenant_id = $1 and batch_id = $2 and entity = 'patients'`, [env.victim.tenantId, appliedB.batchId])).rows[0].h as string;
      const known = (await asImportOwner(env, env.actor.tenantId, (db) => db.query(`select import_known_patients('legacy_isolasi', array[$1]) as k`, [hash]))).rows[0].k as string[];
      const rollback = await leavesAlone(env, `select state, (select count(*)::int from patients p where p.tenant_id = b.tenant_id) as patients from import_batches b where id = $1`, [appliedB.batchId],
        () => execOutcome(asImportOwner(env, env.actor.tenantId, (db) => rollbackImportBatch(db, appliedB.batchId, "owner_cancelled"))));
      const keyedRun = await stageKeyed(env, env.actor.tenantId, env.actor.branchId, actorOwner, vk);
      const attempts = {
        rollback,
        known: known.includes(hash) ? "done" : "not_seen",
        // Same key, same file, the caller's own tenant: a replay of B's batch only as B; as A a new batch of A ("not_seen").
        stageKey: keyedRun.replayed && keyedRun.batchId === vk.batchId ? "done" : keyedRun.batchId !== vk.batchId && !keyedRun.replayed ? "not_seen" : "leaked",
        approve,
        stage: await execOutcome(stage(env, env.victim.tenantId, env.victim.branchId, actorOwner)),
        apply: await execOutcome(applyApproved(executor(env), {
          tenantId: env.actor.tenantId, actorStaffId: actorOwner, batchId: approved.batchId, validationRevision: approved.validationRevision,
          manifestSha256: approved.validatedManifestSha256, dek: approved.dek, env: importEnv,
        })),
      };
      const after = (await env.owner.query(`select state from import_batches where id = $1`, [approved.batchId])).rows[0]?.state as string;
      if (attempts.apply !== "done" && after !== "approved") throw new Error(`isolation: B's approved batch moved to ${after}`);
      return {
        attempts,
        body: approve === "done" ? asJson({ res, manifest: vb.manifestSha, attempts, after }) : { error: "not_found", attempts, after },
      };
    },
  },
  {
    kind: "export",
    id: "modules/import/dry-run.export",
    marker: (env) => createHash("sha256").update(`victim-import-${env.victim.tenantId}`).digest("hex"),
    async run(env) {
      const vb = await ensureVictimBatch(env);
      env.victimSecret(vb.manifestSha);
      const list = await asImportOwner(env, env.actor.tenantId, (db) => listImportBatches(db));
      const matched = list.find((b) => b.batchId === vb.batchId);
      const dry = dryRunValidateImport({
        tenantHmacKey: randomBytes(32),
        sourceSystem: "legacy_actor",
        cutoverDate: "2026-11-25",
        knownBranchCodes: new Set(["KMG"]),
        knownServiceCodes: new Set(["FAC-01"]),
        patients: [
          {
            externalId: "P-ISO-1",
            fullName: "Pasien Iso",
            birthDate: "1990-01-01",
            sex: "female",
            branchCode: "KMG",
          },
        ],
        packages: [],
        balances: [],
        receivables: [],
        bookingDps: [],
      });
      if (!dry.ok) return { attempts: { export: "ERR_INVALID_INPUT" }, body: asJson({ ok: false }) };
      return {
        attempts: { export: matched ? "done" : "ERR_NOT_FOUND" },
        body: asJson({
          csv: formatDryRunReconciliationCsv(dry.summary),
          matchedManifest: matched?.validatedManifestSha256 ?? null,
        }),
      };
    },
  },
);
