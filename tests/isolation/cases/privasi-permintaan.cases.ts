// DEL-2 tenant isolation cases for UX-30 ▸ Permintaan (PR-50; T-121, migration 0134).
// Verifies cross-tenant refusal on /privasi/permintaan, /privasi/permintaan/[id], and all write actions.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { approveCopyTask, openTaskCopy, sendCopyTask } from "../../../src/modules/privacy/copy-tasks";
import { assignDsr, bindDsrSubject, closeDsr, confirmCopyHandoff, getDsr, linkDsrEvidence, listDsrs, logDsr, verifyDsrIdentity } from "../../../src/modules/privacy/requests";
import { leavesAlone } from "../as-staff";
import { defineCases, type IsolationCase, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

const owners = new Map<string, string>();
async function ownerOf(env: IsolationEnv, tenantId: string): Promise<string> {
  const known = owners.get(tenantId);
  if (known) return known;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`owner.dsr121.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "owner dsr" });
  const c = await env.owner.connect();
  try {
    await assignRole(c, { tenantId, staffId, role: "owner" });
  } finally {
    c.release();
  }
  owners.set(tenantId, acc);
  return acc;
}

async function as<T>(env: IsolationEnv, tenantId: string, fn: (db: never) => Promise<T>): Promise<T> {
  const ctx = await resolveContext(env.app, await ownerOf(env, tenantId), { tenantId, actingRole: "owner" });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}

let runs = 0;
const latest = new Map<string, { dsrId: string; mrn: string; patientId: string; branch: string; staff: string }>();

async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const branch = (await env.owner.query<{ id: string }>(`select id from branches where tenant_id = $1 limit 1`, [t])).rows[0].id;
  const staff = (await env.owner.query<{ id: string }>(`select id from staff where tenant_id = $1 limit 1`, [t])).rows[0].id;
  const mrn = `RM-${String(800000 + ++runs).padStart(6, "0")}`;
  const patientId = (
    await env.owner.query<{ id: string }>(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, 'Pasien Isolasi DSR', '1990-01-01', 'female', 'newborn_via_guardian', 'Sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
      [t, mrn, branch, staff],
    )
  ).rows[0].id;
  const { id: dsrId } = await as(env, t, (db) =>
    logDsr(db, crypto.randomUUID(), {
      patientId,
      requester: "patient",
      right: "access",
      channel: "in_person",
      receivedAt: new Date(Date.now() - 60_000),
    }),
  );
  for (const s of [dsrId, mrn]) env.victimSecret(s);
  const r = { dsrId, mrn, patientId, branch, staff };
  latest.set(t, r);
  return r;
}

// B's request that waits for its hand-over: a verified access request, passed to the branch, the copy checked by a doctor there.
let doctor: { tenantId: string; acc: string } | null = null;
async function checkedCopy(env: IsolationEnv, v: { patientId: string; branch: string; staff: string }) {
  const t = env.victim.tenantId;
  const dsrId = (await as(env, t, (db) => logDsr(db, crypto.randomUUID(), { patientId: v.patientId, requester: "patient", right: "access", channel: "in_person", receivedAt: new Date(Date.now() - 60_000) }))).id;
  await as(env, t, (db) => verifyDsrIdentity(db, dsrId, "ktp_in_person"));
  await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4)`, [t, v.branch, v.patientId, v.staff]);
  const task = await as(env, t, (db) => sendCopyTask(db, crypto.randomUUID(), dsrId, v.branch));
  const copy = (await env.owner.query<{ id: string }>(`insert into record_copy_requests (tenant_id, branch_id, patient_id, record_count, reason, requested_by, requested_as)
     values ($1, $2, $3, 1, 'Salinan sintetis', $4, 'records_officer') returning id`, [t, v.branch, v.patientId, v.staff])).rows[0].id;
  if (doctor?.tenantId !== t) {
    const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`dokter.dsr121.${t}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId: t, accountId: acc, displayName: "dokter dsr" });
    const c = await env.owner.connect();
    try {
      await assignBranch(c, { tenantId: t, staffRoleId: await assignRole(c, { tenantId: t, staffId, role: "doctor" }), branchId: v.branch });
    } finally {
      c.release();
    }
    doctor = { tenantId: t, acc };
  }
  const ctx = await resolveContext(env.app, doctor.acc, { tenantId: t, actingRole: "doctor", activeBranchId: v.branch });
  await withTenantContext(env.app, ctx, (db) => openTaskCopy(db, copy));
  await withTenantContext(env.app, ctx, (db) => approveCopyTask(db, crypto.randomUUID(), task, copy));
  await env.owner.query(`select pg_sleep(0.02)`); // the hand-over counts milliseconds, the copy microseconds
  for (const s of [dsrId, copy]) env.victimSecret(s);
  return { dsrId, copy };
}

const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

export default defineCases(
  // The list is a slot of its own beside the open request (list-record.tsx): @daftar on the list's address, its default on a request's.
  ...["/privasi/permintaan", "/privasi/permintaan/@daftar", "/privasi/permintaan/@daftar#default"].map((id): IsolationCase => ({
    kind: "route",
    id,
    expect: "filtered",
    marker: (env) => latest.get(env.victim.tenantId)?.mrn ?? "",
    async run(env) {
      await victim(env);
      return { status: 200, body: JSON.parse(JSON.stringify(await as(env, env.actor.tenantId, (db) => listDsrs(db, { state: "all" })))) };
    },
  })),
  {
    // The form page reads the same list (its gate) and shows none of it.
    kind: "route",
    id: "/privasi/permintaan/baru",
    expect: "filtered",
    marker: (env) => latest.get(env.victim.tenantId)?.mrn ?? "",
    async run(env) {
      await victim(env);
      return { status: 200, body: JSON.parse(JSON.stringify(await as(env, env.actor.tenantId, (db) => listDsrs(db, { state: "all", right: null })))) };
    },
  },
  {
    kind: "route",
    id: "/privasi/permintaan/[id]",
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.dsrId ?? "",
    async run(env) {
      const v = await victim(env);
      return as(env, env.actor.tenantId, (db) =>
        getDsr(db, v.dsrId).then(
          (d) => ({ status: 200, body: JSON.parse(JSON.stringify(d)) }),
          (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e)),
        ),
      );
    },
  },
  {
    kind: "action",
    id: "app/(app)/privasi/permintaan/actions",
    marker: (env) => latest.get(env.victim.tenantId)?.dsrId ?? "",
    async run(env) {
      const v = await victim(env);
      const me = env.actor.tenantId;
      // a request of B without its patient, and one whose copy waits for the hand-over
      const open = (await as(env, env.victim.tenantId, (db) => logDsr(db, crypto.randomUUID(), { patientId: null, requester: "patient", right: "access", channel: "phone", receivedAt: new Date(Date.now() - 60_000) }))).id;
      env.victimSecret(open);
      const ready = await checkedCopy(env, v);
      const ref = `SR-${crypto.randomUUID().slice(0, 8)}`;
      const officer = (await env.owner.query<{ id: string }>(`select s.id from staff s join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id where s.tenant_id = $1 and m.account_id = $2`,
        [env.victim.tenantId, await ownerOf(env, env.victim.tenantId)])).rows[0].id;
      const steps = await leavesAlone(env,
        `select to_jsonb(d)::text as row, (select count(*)::int from record_copy_handoffs h where h.tenant_id = d.tenant_id) as given from data_subject_requests d where d.tenant_id = $1 order by d.id`,
        [env.victim.tenantId], async () => ({
          bind: await outcome(as(env, me, (db) => bindDsrSubject(db, open, v.patientId))),
          assign: await outcome(as(env, me, (db) => assignDsr(db, ready.dsrId, officer))),
          handOver: await outcome(as(env, me, (db) => confirmCopyHandoff(db, ready.dsrId, { copyRequestId: ready.copy, artifactSha256: null, channel: "in_person", handedOffAt: new Date(), handoffRef: ref }))),
          link: await outcome(as(env, me, (db) => linkDsrEvidence(db, ready.dsrId, { kind: "record_copy", linkId: ready.copy, handoffRef: ref, addressesRequest: false }))),
        }));
      const verify = await outcome(as(env, me, (db) => verifyDsrIdentity(db, v.dsrId, "ktp_in_person")));
      const close = await outcome(
        as(env, me, (db) =>
          closeDsr(db, v.dsrId, {
            outcome: "withdrawn",
            basisCode: "withdrawn_by_requester",
            withdrawalSource: "in_person",
            withdrawalAttestation: "Pembatalan isolasi lintas tenant",
          }),
        ),
      );
      return { attempts: { ...steps, verify, close }, body: { ...steps, verify, close, dsrId: verify === "done" ? v.dsrId : null } };
    },
  },
);
