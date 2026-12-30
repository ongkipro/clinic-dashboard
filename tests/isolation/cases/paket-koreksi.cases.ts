// P18 (migrations 0220, 0222): Perpanjang Paket, Pulihkan Sesi, Paket Akan Berakhir and Koreksi Sesi Paket. Each run seeds in B a patient with two
// packages: one ending in five days with three performed sessions (none, asked and answered corrections), one expired with its value on the
// balance; then runs as the caller's own manager, cashier, doctor and owner: nothing of B is listed, found or changed. As B's staff (positive
// control) everything succeeds. Synthetic data (MIG-2).
import { unscheduledPlans } from "../../../src/modules/clinical/plans/plans";
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { runPackageExpiryScan } from "../../../src/modules/packages/expiry";
import { expiringPackages, unscheduledPackages, extendPackage, packageExtension, restorePackage } from "../../../src/modules/packages/extension";
import { reserveSession, setPackageContents } from "../../../src/modules/packages/packages";
import { answerReversal, decideReversal, requestReversal, reversalsForMe, sessionReversal } from "../../../src/modules/packages/reversal";
import { finishTreatment, startTreatment } from "../../../src/modules/treatment/treatment";
import { stepUpForTests } from "../../support/step-up";
import { defineCases, type IsolationEnv } from "../case";
import { png } from "../../support/png";

process.env.DEPLOY_ENV = "local";

type CaseRole = "fo_cashier" | "owner" | "manager" | "facility_head" | "doctor";
type Q = { query: (s: string, a?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
const who = new Map<string, { acc: string; staff: string }>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole) {
  const k = `${tenantId}:${role}`;
  const known = who.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.p18.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Koreksi ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role !== "owner") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  const m = { acc, staff: staffId };
  who.set(k, m);
  return m;
}
async function as<T>(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const { acc } = await member(env, tenantId, branchId, role);
  const ctx = await resolveContext(env.app, acc, { tenantId, actingRole: role, activeBranchId: role === "owner" ? undefined : branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);
const k = () => crypto.randomUUID();

type Seed = { name: string; pkg: string; expired: string; sessions: string[]; asked: string; confirmed: string; today: string; before: string; restore: { sessions: number; value: number } };
const latest = new Map<string, Seed>();
const templates = new Map<string, { item: string; service: string; version: string }>();
let runs = 0;
async function victim(env: IsolationEnv): Promise<Seed> {
  const t = env.victim.tenantId; const b = env.victim.branchId;
  const by = <T>(role: CaseRole, fn: (db: never) => Promise<T>) => as(env, t, b, role, fn);
  const doc = await member(env, t, b, "doctor");
  let tpl = templates.get(t);
  if (!tpl) {
    const own = await member(env, t, b, "owner"); const fh = await member(env, t, b, "facility_head");
    for (const [kind, br] of [["str", null], ["sip", b]] as const) {
      const id = (await env.owner.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
         values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`, [t, doc.staff, kind, `PK-${k().slice(0, 8)}`, br, br ? "2099-12-31" : null, own.staff])).rows[0].id;
      await env.owner.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh.staff]);
    }
    const svc = await by("owner", (db) => publish(db, { kind: "service", code: `P18S-${t.slice(0, 6).toUpperCase()}` }, {
      name: "Layanan Rahasia Koreksi", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "facial", prep_min: 10, treatment_min: 30,
      buffer_min: 10, indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Baru"));
    if (svc.approvalId) await by("facility_head", (db) => (db as Q).query(`select approval_decide($1, true, null)`, [svc.approvalId]));
    const pk = await by("owner", (db) => publish(db, { kind: "package", code: `P18P-${t.slice(0, 6).toUpperCase()}` },
      { name: `Paket Koreksi ${t.slice(0, 8)}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 400_000 } as never, "Baru"));
    await by("owner", (db) => setPackageContents(db, k(), pk.versionId, [{ serviceItemId: svc.itemId, count: 4 }]));
    await env.owner.query(`insert into branch_services (tenant_id, branch_id, item_id) select $1, $2, $3 where exists (select 1 from branch_services where tenant_id = $1 and branch_id = $2) on conflict do nothing`, [t, b, svc.itemId]);
    tpl = { item: pk.itemId, service: svc.itemId, version: svc.versionId };
    templates.set(t, tpl);
  }
  const name = `Pasien Rahasia Koreksi ${t.slice(0, 8)} ${++runs}`;
  const id = k().replace(/-/g, "");
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t, name, b, doc.staff, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  const buy = async () => {
    const { invoiceId } = await by("fo_cashier", (db) => openKasirInvoice(db, k(), { patientId: patient }));
    await by("fo_cashier", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: tpl!.item, quantity: 1 }]));
    await by("fo_cashier", (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: 400_000, cashTendered: 400_000 }]));
    return (await env.owner.query(`select id from packages where invoice_id = $1`, [invoiceId])).rows[0].id as string;
  };
  const end = async (pkg: string, days: number) => {
    await env.owner.query(`alter table packages disable trigger packages_guard`);
    await env.owner.query(`update packages set created_at = created_at - interval '40 days', validity_end = now() + make_interval(days => $2) where id = $1`, [pkg, days]);
    await env.owner.query(`alter table packages enable always trigger packages_guard`);
  };
  const expired = await buy();
  await end(expired, -2);
  await runPackageExpiryScan(env.app);
  const pkg = await buy();
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, patient, doc.staff])).rows[0].id as string;
  const { examId } = await by("doctor", (db) => openExam(db, k(), visit));
  const { planId } = await by("doctor", (db) => createPlan(db, k(), examId, "Program Rahasia", "Kondisi rahasia"));
  const items: string[] = [];
  for (let i = 0; i < 3; i++) items.push((await by("doctor", (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: tpl!.version, qty: 1 }))).itemId);
  await by("doctor", (db) => signRecord(db, k(), examId, stepUpForTests()));
  const text = await by("doctor", (db) => consentText(db, visit, planId));
  await by("doctor", (db) => captureConsent(db, k(), { visitId: visit, planId, signer: "patient", expectedHash: text.content_hash, signature: png() }));
  const sessions: string[] = [];
  for (const planItemId of items) {
    sessions.push((await by("fo_cashier", (db) => reserveSession(db, k(), pkg, visit))).sessionId);
    const { executionId } = await by("doctor", (db) => startTreatment(db, k(), visit, { planItemId, performerId: doc.staff, identityConfirmed: true }));
    await by("doctor", (db) => finishTreatment(db, k(), executionId, { outcome: "completed" }));
  }
  await end(pkg, 5);
  const { reversalId: asked } = await by("fo_cashier", (db) => requestReversal(db, k(), sessions[1], "Pasien salah"));
  const { reversalId: confirmed } = await by("fo_cashier", (db) => requestReversal(db, k(), sessions[2], "Pasien salah"));
  await by("doctor", (db) => answerReversal(db, k(), confirmed, true, "Bukan pasien ini"));
  const x = await by("manager", (db) => packageExtension(db, expired));
  const s: Seed = { name, pkg, expired, sessions, asked, confirmed, today: x.today, before: x.sold_on, restore: { sessions: x.restore.sessions, value: x.restore.value } };
  for (const v of [name, patient, pkg, expired, asked, confirmed, ...sessions]) env.victimSecret(v);
  latest.set(t, s);
  return s;
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const route = (id: string, expect: "filtered" | "not-found", run: (env: IsolationEnv, v: Seed) => Promise<{ status: number; body: unknown }>) =>
  ({ kind: "route" as const, id, expect, marker, async run(env: IsolationEnv) { return run(env, await victim(env)) as never; } });
// a refused read answers null; as B it proves the marker
const read = (env: IsolationEnv, session: string) => asMine(env, "owner", (db) => sessionReversal(db, session).then((x) => x.patient?.name ?? null, () => null));

export default defineCases(
  route("/kasir/paket-saldo/belum-dijadwalkan", "filtered", (env) => asMine(env, "manager", async (db) => ok({ ...(await unscheduledPackages(db)), plans: await unscheduledPlans(db) }))),
  route("/kasir/paket-saldo/akan-berakhir", "filtered", (env) => asMine(env, "manager", async (db) => ok(await expiringPackages(db)))),
  route("/kasir/paket-saldo/[patientId]/perpanjang/[packageId]", "not-found", (env, v) => asMine(env, "owner", (db) => packageExtension(db, v.pkg).then(ok, notFound))),
  route("/kasir/paket-saldo/koreksi-sesi/[sessionId]", "not-found", async (env, v) => {
    // the "waiting" card of Persetujuan and Paket & Saldo reads the list: it never holds B's rows
    const waiting = await asMine(env, "owner", (db) => reversalsForMe(db));
    return asMine(env, "owner", (db) => sessionReversal(db, v.sessions[0]).then((x) => ok({ x, waiting }), (e) => Promise.resolve(notFound(e)).then((r) => ({ ...r, body: { waiting } }))));
  }),
  route("/permintaan/koreksi-sesi/[sessionId]", "not-found", async (env, v) => {
    const waiting = await asMine(env, "doctor", (db) => reversalsForMe(db));
    return asMine(env, "doctor", (db) => sessionReversal(db, v.sessions[1]).then((x) => ok({ x, waiting }), (e) => Promise.resolve(notFound(e)).then((r) => ({ ...r, body: { waiting } }))));
  }),
  {
    kind: "action",
    id: "app/(app)/kasir/paket-saldo/extension-actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const lost = { from: v.today, until: v.today, reason: "Coba lintas" };
      const attempts = {
        extend: await outcome(asMine(env, "manager", (db) => extendPackage(db, k(), v.pkg, { kind: "patient", days: 5, reason: "Coba lintas" }))),
        clinic: await outcome(asMine(env, "owner", (db) => extendPackage(db, k(), v.pkg, { kind: "clinic", ...lost }))),
        restore: await outcome(asMine(env, "manager", (db) => restorePackage(db, k(), v.expired, { ...lost, from: v.before, until: v.before, ...v.restore }))),
      };
      return { attempts, body: { ...attempts, read: await read(env, v.sessions[0]) } };
    },
  },
  {
    kind: "action",
    id: "app/(app)/kasir/paket-saldo/koreksi-sesi/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const attempts = {
        request: await outcome(asMine(env, "fo_cashier", (db) => requestReversal(db, k(), v.sessions[0], "Coba lintas"))),
        answer: await outcome(asMine(env, "doctor", (db) => answerReversal(db, k(), v.asked, true, "Coba lintas"))),
        decide: await outcome(asMine(env, "owner", (db) => decideReversal(db, k(), v.confirmed, true, null))),
      };
      return { attempts, body: { ...attempts, read: await read(env, v.sessions[0]) } };
    },
  },
);
