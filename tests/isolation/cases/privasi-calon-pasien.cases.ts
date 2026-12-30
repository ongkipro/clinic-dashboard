// DEL-2 tenant isolation cases of lane b-access-2: the caller registered from Buat Janji (0226), and the pages of 0228: Permintaan Calon Pasien (ACCESS-12, -13, -30), the breach letter, Kebijakan Penyimpanan
// Data and Salinan Rekam Medis (CLINICAL-39). Each run seeds in B a lead with a request, a breach with a secret text, a processor and a copy
// task. As A's owner or doctor nothing of B is read, cleared, passed on or approved; as B's own people it works. Synthetic data (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { createLead } from "../../../src/modules/crm/leads/leads";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { clearExpired, contactRequest, contactRequests, decideContact, dueContacts, noticeContact, requestContactClearing, setClearingRule } from "../../../src/modules/privacy/contacts/contacts";
import { registerCaller } from "../../../src/modules/patients/patients";
import { approveCopyTask, copyTasks, dataOfficers, openTaskCopy, sendCopyTask } from "../../../src/modules/privacy/copy-tasks";
import { breachLetterPrinted, overview, recordBreach, saveProcessor } from "../../../src/modules/privacy/privacy";
import { logDsr, verifyDsrIdentity } from "../../../src/modules/privacy/requests";
import { defineCases, type IsolationCase, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type Who = { acc: string; staffId: string; branch?: string };
const people = new Map<string, Who>();
async function person(env: IsolationEnv, tenantId: string, role: "owner" | "doctor" | "central_cs"): Promise<Who> {
  const known = people.get(`${tenantId}:${role}`);
  if (known) return known;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`${role}.cp228.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `${role} data ${tenantId}` });
  const branch = role === "doctor" ? (await env.owner.query(`select id from branches where tenant_id = $1 order by created_at, id limit 1`, [tenantId])).rows[0].id as string : undefined;
  const c = await env.owner.connect();
  try {
    const staffRoleId = await assignRole(c, { tenantId, staffId, role });
    if (branch) await assignBranch(c, { tenantId, staffRoleId, branchId: branch });
  } finally {
    c.release();
  }
  const w = { acc, staffId, branch };
  people.set(`${tenantId}:${role}`, w);
  return w;
}
async function as<T>(env: IsolationEnv, tenantId: string, role: "owner" | "doctor" | "central_cs", fn: (db: never) => Promise<T>): Promise<T> {
  const w = await person(env, tenantId, role);
  const ctx = await resolveContext(env.app, w.acc, { tenantId, actingRole: role, activeBranchId: w.branch });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const key = () => crypto.randomUUID();
let runs = 0;
type V = { lead: string; old: string; request: string; breach: string; task: string; copy: string; mrn: string; secret: string; caller: string };
const latest = new Map<string, V>();
async function victim(env: IsolationEnv): Promise<V> {
  const t = env.victim.tenantId;
  const doc = await person(env, t, "doctor");
  const secret = `Rahasia 0228 ${t.slice(0, 8)} ${++runs}`;
  const { leadId: lead } = await as(env, t, "central_cs", (db) => createLead(db, key(), { source: "phone", contactName: "Budi Sintetis", contactPhone: `+62811${String(2280000 + runs)}` }));
  const request = await as(env, t, "owner", (db) => requestContactClearing(db, key(), { kind: "erase", leadId: lead, askedAt: new Date(Date.now() - 60_000) }));
  const { breachId: breach } = await as(env, t, "owner", (db) => recordBreach(db, key(), { awareAt: new Date(Date.now() - 60_000), description: secret, affectedCount: 1, dataCategories: "Nama" }));
  await as(env, t, "owner", (db) => saveProcessor(db, key(), null, { name: `Pihak ${secret}`, service: "Server", data_categories: "Semua", location: "Jakarta", role: "processor", cross_border: false }));
  const mrn = `RM-${String(822800 + runs)}`;
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, $2, 'Pasien Isolasi Salinan', '1990-01-01', 'female', 'newborn_via_guardian', 'Sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`, [t, mrn, doc.branch, doc.staffId])).rows[0].id as string;
  await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4)`, [t, doc.branch, patient, doc.staffId]);
  const { id: dsr } = await as(env, t, "owner", (db) => logDsr(db, key(), { patientId: patient, requester: "patient", right: "access", channel: "in_person", receivedAt: new Date(Date.now() - 60_000) }));
  await as(env, t, "owner", (db) => verifyDsrIdentity(db, dsr, "ktp_in_person"));
  const task = await as(env, t, "owner", (db) => sendCopyTask(db, key(), dsr, doc.branch!));
  const copy = (await env.owner.query(`insert into record_copy_requests (tenant_id, branch_id, patient_id, record_count, reason, requested_by, requested_as) values ($1, $2, $3, 1, 'Salinan sintetis', $4, 'doctor') returning id`,
    [t, doc.branch, patient, doc.staffId])).rows[0].id as string;
  const { leadId: old } = await as(env, t, "central_cs", (db) => createLead(db, key(), { source: "phone", contactName: "Lama Sintetis", contactPhone: `+62813${String(2280000 + runs)}` }));
  await env.owner.query(`alter table leads disable trigger leads_guard`);
  await env.owner.query(`update leads set created_at = created_at - interval '30 months', updated_at = updated_at - interval '30 months' where id = $1`, [old]);
  await env.owner.query(`alter table leads enable always trigger leads_guard`);
  await env.owner.query(`alter table lead_events disable trigger user`);
  await env.owner.query(`update lead_events set created_at = created_at - interval '30 months' where lead_id = $1`, [old]);
  for (const g of (await env.owner.query(`select tgname from pg_trigger where tgrelid = 'lead_events'::regclass and not tgisinternal`)).rows) await env.owner.query(`alter table lead_events enable always trigger ${g.tgname as string}`);
  const v = { lead, old, request, breach, task, copy, mrn, secret, caller: `Penelepon Sintetis ${mrn}` };
  for (const s of Object.values(v)) env.victimSecret(s);
  latest.set(t, v);
  return v;
}
const json = (v: unknown) => JSON.parse(JSON.stringify(v));
const marker = (k: keyof V) => (env: IsolationEnv) => latest.get(env.victim.tenantId)?.[k] ?? "";
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const found = (p: Promise<unknown>) => p.then((d) => ({ status: 200, body: json(d) }), (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e)));

export default defineCases(
  // The list is a slot of its own beside the open request (list-record.tsx): @daftar on the list's address, its default on a request's.
  ...["/privasi/calon-pasien", "/privasi/calon-pasien/@daftar", "/privasi/calon-pasien/@daftar#default"].map((id): IsolationCase => ({
    kind: "route", id, expect: "filtered", marker: marker("request"),
    async run(env) {
      await victim(env);
      return { status: 200, body: json(await as(env, env.actor.tenantId, "owner", (db) => contactRequests(db))) };
    },
  })),
  {
    kind: "route", id: "/privasi/calon-pasien/[id]", expect: "not-found", marker: marker("request"),
    async run(env) {
      const v = await victim(env);
      return found(as(env, env.actor.tenantId, "owner", (db) => contactRequest(db, v.request)));
    },
  },
  {
    kind: "action", id: "app/(app)/privasi/calon-pasien/actions", marker: marker("request"),
    async run(env) {
      const v = await victim(env);
      const me = env.actor.tenantId;
      const ask = await outcome(as(env, me, "owner", (db) => requestContactClearing(db, key(), { kind: "question", leadId: v.lead, askedAt: new Date(Date.now() - 60_000) })));
      const decide = await outcome(as(env, me, "owner", (db) => decideContact(db, key(), v.request, { state: "declined", reason: "withdrawn", told: "phone" })));
      return { attempts: { ask, decide }, body: { ask, decide, request: decide === "done" ? v.request : null } };
    },
  },
  {
    // Clearing by time (0264): B has a chat-less lead of 30 months ago; A's officer does not see it.
    kind: "route", id: "/privasi/lewat-masa-simpan", expect: "filtered", marker: marker("old"),
    async run(env) {
      await victim(env);
      return { status: 200, body: json(await as(env, env.actor.tenantId, "owner", (db) => dueContacts(db))) };
    },
  },
  {
    // Each clinic has its own keeping period in force, so the refusal is the clinic's and not the switch's.
    kind: "action", id: "app/(app)/privasi/lewat-masa-simpan/actions", marker: marker("old"),
    async run(env) {
      const v = await victim(env);
      const from = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
      await as(env, env.actor.tenantId, "owner", (db) => setClearingRule(db, key(), { months: 24, from, responsible: "Petugas Sintetis", responsibleOn: from }));
      const notice = await outcome(as(env, env.actor.tenantId, "owner", (db) => noticeContact(db, key(), { leadId: v.old, outcome: "told", channel: "phone", toldAt: new Date(Date.now() - 80 * 3_600_000) })));
      const expire = await outcome(as(env, env.actor.tenantId, "owner", (db) => clearExpired(db, key(), { leadId: v.old, nothingOpen: true })));
      return { attempts: { expire, notice }, body: { expire, notice, lead: expire === "done" ? v.old : null } };
    },
  },
  {
    // The two papers show the clinic's own processors and heading (overview, paperHead).
    kind: "route", id: "/privasi/kebijakan", expect: "filtered", marker: marker("secret"),
    async run(env) {
      await victim(env);
      return { status: 200, body: json((await as(env, env.actor.tenantId, "owner", (db) => overview(db))).processors) };
    },
  },
  {
    kind: "route", id: "/privasi/kebocoran/[id]/surat", expect: "not-found", marker: marker("secret"),
    async run(env) {
      const v = await victim(env);
      return found(as(env, env.actor.tenantId, "owner", async (db) => {
        await breachLetterPrinted(db, v.breach);
        return (await overview(db)).breaches.find((b) => b.id === v.breach);
      }));
    },
  },
  {
    kind: "route", id: "/salinan-rekam-medis", expect: "filtered", marker: marker("mrn"),
    async run(env) {
      await victim(env);
      const victimOfficer = `owner data ${env.victim.tenantId}`;
      env.victimSecret(victimOfficer);
      // 0590: data_officer_names lists only the caller's own clinic's data officers.
      const res = await as(env, env.actor.tenantId, "doctor", async (db) => ({ tasks: await copyTasks(db), officers: await dataOfficers(db) }));
      if (env.actor.tenantId === env.victim.tenantId && !res.officers.includes(victimOfficer)) {
        throw new Error("data_officer_names missing victim owner in positive control");
      }
      return { status: 200, body: json(res) };
    },
  },
  {
    // The file of a task: A's doctor cannot open the copy of B.
    kind: "route", id: "/salinan-rekam-medis/[id]/berkas#route", expect: "not-found", marker: marker("mrn"),
    async run(env) {
      const v = await victim(env);
      return found(as(env, env.actor.tenantId, "doctor", async (db) => ({ mrn: v.mrn, pdf: (await openTaskCopy(db, v.copy)).length })));
    },
  },
  {
    kind: "action", id: "app/(app)/salinan-rekam-medis/actions", marker: marker("task"),
    async run(env) {
      const v = await victim(env);
      await outcome(as(env, env.actor.tenantId, "doctor", (db) => openTaskCopy(db, v.copy))); // B's doctor opens it before the check
      const approve = await outcome(as(env, env.actor.tenantId, "doctor", (db) => approveCopyTask(db, key(), v.task, v.copy)));
      return { attempts: { approve }, body: { approve, task: approve === "done" ? v.task : null } };
    },
  },
  {
    // GAPS N03.6: A's CS cannot register a caller at B's branch; at its own branch B's CS can.
    kind: "action", id: "app/(app)/jadwal/baru/caller-actions", marker: marker("caller"),
    async run(env) {
      const v = await victim(env);
      let made: string | null = null;
      const book = await outcome(as(env, env.actor.tenantId, "central_cs", async (db) => {
        const r = await registerCaller(db, key(), { full_name: v.caller, birth_date: "1990-01-01", sex: "female", phone: `+62812${String(2280000 + runs)}`, branch_id: env.victim.branchId }, "new");
        made = r.ok ? v.caller : null;
      }));
      return { attempts: { book }, body: { book, made } };
    },
  },
);
