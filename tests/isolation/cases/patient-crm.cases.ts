// Wave 70 patient-crm (PLAN 4, 21, 22, 23; HYG-AUDIT-106): Laporkan Keluhan from a message, a low survey score or a patient, Jadikan Lead, Buat Janji
// from a lead, the shell's patient search and the Paket & Saldo search. Each run seeds in B a fresh patient, an inbound message of its matched
// conversation, a low survey and a lead at a bookable branch of B's own; the caller (A's central CS or cashier) finds none of it, and every write on it
// is refused; as B the reads return it and the writes succeed. Synthetic data (MIG-2); no network (DEC-082).
import type pg from "pg";
import { readJanji } from "../../../src/app/(app)/lead/[id]/janji/data";
import { readLapor } from "../../../src/app/(app)/keluhan/lapor/data";
import { flagLowSurvey } from "../../../src/app/(app)/keluhan/lapor/survey";
import type { Role } from "../../../src/auth/policy";
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { issueKasirInvoice, openKasirInvoice } from "../../../src/modules/cashier/kasir/kasir";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { flagComplaint } from "../../../src/modules/clinical/complaints/complaints";
import { bookLead } from "../../../src/modules/crm/leads/book";
import { createLead } from "../../../src/modules/crm/leads/leads";
import { recordSurvey } from "../../../src/modules/crm/surveys/surveys";
import { flagMessage } from "../../../src/modules/messaging/inbox/flag";
import { inboundText } from "../../../src/modules/messaging/inbox/fixtures";
import { receiveMetaWebhook, updateConversation } from "../../../src/modules/messaging/inbox/inbox";
import { mockMetaAppSecret, signMeta } from "../../../src/modules/messaging/inbox/mock";
import { mockWabaGraphPort } from "../../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, revokeWaba, startWabaSignup } from "../../../src/modules/messaging/waba/waba";
import { setHours, setServices, upsertRoom } from "../../../src/modules/org/branches/branches";
import { type ActingContext, assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { searchPatients } from "../../../src/modules/packages/packages";
import { findPatients } from "../../../src/modules/patients/search/search";
import { slots } from "../../../src/modules/scheduling/booking/booking";
import { setWeek } from "../../../src/modules/scheduling/rosters/rosters";
import { defineCases, expectLive, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });

const key = () => crypto.randomUUID();
const people = new Map<string, { acc: string; staffId: string }>();
async function member(env: IsolationEnv, tenantId: string, role: Role, branchId?: string) {
  const k = `${tenantId}:${role}:${branchId ?? ""}`;
  const known = people.get(k);
  if (known) return known;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.pcrm.${people.size}.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf CRM ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (branchId) await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  const m = { acc, staffId };
  people.set(k, m);
  return m;
}
async function as<R>(env: IsolationEnv, tenantId: string, role: Role, branchId: string | undefined, fn: (db: pg.PoolClient, c: ActingContext) => Promise<R>): Promise<R> {
  const m = await member(env, tenantId, role, branchId);
  const c = await resolveContext(env.app, m.acc, { tenantId, actingRole: role, activeBranchId: branchId });
  return withTenantContext(env.app, c, (db) => fn(db, c));
}
const asCs = <R>(env: IsolationEnv, fn: (db: pg.PoolClient, c: ActingContext) => Promise<R>) => as(env, env.actor.tenantId, "central_cs", undefined, fn);

// B's own bookable branch: hours, a room, one service and a rostered doctor (its own branch, so no other case's schedule changes).
const bookable = new Map<string, { branch: string; version: string; item: string; date: string }>();
async function bookableB(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const known = bookable.get(t);
  if (known) return known;
  const branch = (await env.owner.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'PCRM', 'Cabang CRM Rahasia', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const own = <R>(fn: (db: pg.PoolClient) => Promise<R>) => as(env, t, "owner", undefined, fn);
  const doc = await member(env, t, "doctor", branch);
  await own((db) => setHours(db, branch, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "07:00", closes: "22:00" }))));
  await own((db) => upsertRoom(db, branch, { name: "Ruang CRM", kind: "consultation" }));
  const v = await own((db) => publish(db, { kind: "service", code: "ISO-PCRM" }, {
    name: "Konsultasi CRM", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "I", contraindications: "K", consent_template: "T", delegation: "D", aftercare_text: "A", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }],
  } as never, "Layanan baru"));
  if (v.approvalId) await as(env, t, "facility_head", branch, (db) => decideApproval(db, v.approvalId!, true));
  await own((db) => setServices(db, branch, [v.itemId]));
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + 9 * 86_400_000));
  const m = new Date(`${date}T12:00:00Z`);
  m.setUTCDate(m.getUTCDate() - ((m.getUTCDay() + 6) % 7));
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => { const x = new Date(m); x.setUTCDate(x.getUTCDate() + i); return x.toISOString().slice(0, 10); });
  await own((db) => setWeek(db, branch, days[0], [doc.staffId], days.map((d) => ({ staffId: doc.staffId, date: d, starts: "07:00", ends: "22:00", kind: "work" as const }))));
  const r = { branch, version: v.versionId, item: v.itemId, date };
  bookable.set(t, r);
  return r;
}
// B's live WhatsApp number at its branch: the one another case file left, or a new one (one live WABA per tenant).
async function numberB(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const find = async () => (await env.owner.query(`select w.meta_waba_id as meta, r.phone_number_id as pn from waba_routes r join wa_numbers n on n.phone_number_id = r.phone_number_id
     join waba_accounts w on w.id = n.waba_id where w.tenant_id = $1 and r.active and w.state <> 'revoked' and n.branch_id = $2 limit 1`, [t, env.victim.branchId])).rows[0] as { meta: string; pn: string } | undefined;
  const live = await find();
  if (live) return live;
  const own = <R>(fn: (db: pg.PoolClient) => Promise<R>) => as(env, t, "owner", undefined, fn);
  const old = (await env.owner.query(`select id from waba_accounts where tenant_id = $1 and state <> 'revoked'`, [t])).rows[0];
  if (old) await own((db) => revokeWaba(db, old.id, "manual"));
  const taken = new Set((await env.owner.query(`select meta_waba_id from waba_accounts where state <> 'revoked' and meta_waba_id is not null`)).rows.map((r) => r.meta_waba_id as string));
  const code = (["code-verified", "code-verified-2"] as const).find((c) => !taken.has({ "code-verified": "100000000000002", "code-verified-2": "100000000000004" }[c]))!;
  const port = mockWabaGraphPort();
  const { wabaId } = await own((db) => startWabaSignup(db, key(), { onboardingChannel: "cloud_api" }));
  await own((db) => completeWabaSignup(db, wabaId, code, { port }));
  await own((db) => addWaNumber(db, key(), wabaId, { branchId: env.victim.branchId, phoneNumber: `+62815${String(Date.now()).slice(-7)}`, phoneNumberId: `6${String(Date.now()).slice(-10)}` }, { port }));
  return (await find())!;
}

let runs = 0;
type Seed = { name: string; patient: string; message: string; conversation: string; survey: string; lead: string };
const latest = new Map<string, Seed>();
async function victim(env: IsolationEnv): Promise<Seed> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const fo = await member(env, t, "fo_cashier", b);
  const n = ++runs;
  const name = `Pasien CRM Rahasia ${t.slice(0, 8)} ${n}`;
  const patient = (await env.owner.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t, name, b, fo.staffId])).rows[0].id as string;
  const w = await numberB(env);
  const provider = `wamid.PCRMISO${Date.now()}${n}`;
  const raw = JSON.stringify(inboundText({ wabaId: w.meta, phoneNumberId: w.pn }, { id: provider, from: `62877${String(Date.now()).slice(-6)}${n}`, name: "Kontak", text: `Isi rahasia ${name}`, at: Math.floor(Date.now() / 1000) }));
  await receiveMetaWebhook(env.app, raw, signMeta(mockMetaAppSecret()!, raw));
  const m = (await env.owner.query(`select id, conversation_id from messages where provider_message_id = $1`, [provider])).rows[0];
  await as(env, t, "fo_cashier", b, (db) => updateConversation(db, m.conversation_id, { action: "match", patientId: patient, reason: "nomor_baru" }));
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, patient, fo.staffId])).rows[0].id as string;
  await env.owner.query(`alter table visits disable trigger visits_guard`);
  try {
    await env.owner.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [visit, fo.staffId]);
  } finally {
    await env.owner.query(`alter table visits enable always trigger visits_guard`);
  }
  const { surveyId } = await as(env, t, "central_cs", undefined, (db) => recordSurvey(db, key(), { visitId: visit, score: 1 }));
  const { branch } = await bookableB(env);
  const { leadId } = await as(env, t, "central_cs", undefined, (db) => createLead(db, key(), { source: "phone", contactName: `Lead ${name}`, branchId: branch }));
  const s = { name, patient, message: m.id as string, conversation: m.conversation_id as string, survey: surveyId, lead: leadId };
  for (const x of Object.values(s)) env.victimSecret(x);
  latest.set(t, s);
  return s;
}
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const seeded = (env: IsolationEnv) => latest.get(env.victim.tenantId);

export default defineCases(
  { kind: "route", id: "/keluhan/lapor", expect: "not-found", marker: (env) => seeded(env)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      const [pesan, survei, pasien] = [await asCs(env, (db, c) => readLapor(db, c, { pesan: v.message })), await asCs(env, (db, c) => readLapor(db, c, { survei: v.survey })),
        await asCs(env, (db, c) => readLapor(db, c, { pasien: v.patient }))];
      const patient = pasien.kind === "ok" ? pasien.patient : null;
      return pesan.kind === "not-found" && survei.kind === "not-found" && !patient ? { status: 404, body: null } : { status: 200, body: plain({ pesan, survei, patient }) };
    } },
  { kind: "route", id: "/lead/[id]/janji", expect: "not-found", marker: (env) => seeded(env)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      return asCs(env, (db, c) => readJanji(db, c, v.lead, { pasien: v.patient }).then((d) => ({ status: 200, body: plain(d) }),
        (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e))));
    } },
  { kind: "action", id: "app/(app)/keluhan/lapor/actions", marker: (env) => seeded(env)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      await expectLive(env, "B's unflagged message", `not exists (select 1 from complaint_tasks where message_id = $1)`, [v.message]);
      const about = { kind: "klinis" as const, triage: "hijau" as const, summary: "Uji lintas klinik" };
      const attempts = {
        pesan: await outcome(asCs(env, (db) => flagMessage(db, key(), v.message, about))),
        survei: await outcome(asCs(env, (db) => flagLowSurvey(db, key(), v.survey, about))),
        pasien: await outcome(asCs(env, (db) => flagComplaint(db, key(), { ...about, patientId: v.patient, source: "staff_flag", branchId: env.actor.branchId }))),
      };
      return { attempts, body: { ...attempts, name: attempts.pesan === "done" ? v.name : null } };
    } },
  { kind: "action", id: "app/(app)/pesan/lead-action", marker: (env) => seeded(env)?.conversation ?? "",
    async run(env) {
      const v = await victim(env);
      await expectLive(env, "B's conversation without a lead", `not exists (select 1 from leads where conversation_id = $1)`, [v.conversation]);
      const lead = await outcome(asCs(env, (db) => createLead(db, key(), { source: "whatsapp", conversationId: v.conversation })));
      return { attempts: { lead }, body: { lead, conversation: lead === "done" ? v.conversation : null } };
    } },
  { kind: "action", id: "app/(app)/lead/[id]/janji/actions", marker: (env) => seeded(env)?.lead ?? "",
    async run(env) {
      const v = await victim(env);
      const b = await bookableB(env);
      const free = await as(env, env.victim.tenantId, "central_cs", undefined, (db) => slots(db, { branchId: b.branch, versionId: b.version, date: b.date }));
      const book = await outcome(asCs(env, (db) => bookLead(db, key(), { leadId: v.lead, patientId: v.patient, branchId: b.branch, versionId: b.version, startsAt: free[0].startsAt, staffId: free[0].staffId, channel: "phone", note: null })));
      // the caller's own lead with B's patient, branch and service (a second seeded patient: one open lead per patient)
      const w = await victim(env);
      const last = free[free.length - 1];
      const mine = await outcome(asCs(env, async (db) => {
        const { leadId } = await createLead(db, key(), { source: "phone", contactName: "Lead sendiri" });
        return bookLead(db, key(), { leadId, patientId: w.patient, branchId: b.branch, versionId: b.version, startsAt: last.startsAt, staffId: last.staffId, channel: "phone", note: null });
      }));
      return { attempts: { book, mine }, body: { book, lead: book === "done" ? [v.lead, w.lead] : null } };
    } },
  { kind: "action", id: "components/patients/search-action", marker: (env) => seeded(env)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      const t = env.victim.tenantId;
      const { branch, item } = await bookableB(env);
      const { invoiceId } = await as(env, t, "fo_cashier", branch, (db) => openKasirInvoice(db, key(), { patientId: v.patient }));
      await as(env, t, "fo_cashier", branch, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
      const number = (await env.owner.query(`select number from invoices where id = $1`, [invoiceId])).rows[0].number as string;
      const r = await asCs(env, (db) => findPatients(db, v.name));
      const i = await asCs(env, (db) => findPatients(db, number));
      const seen = (x: typeof r) => (x.ok && x.rows.length ? "done" : "not_seen");
      return { attempts: { search: seen(r), invoice: seen(i) }, body: plain([r, i]) };
    } },
  { kind: "action", id: "app/(app)/kasir/paket-saldo/search-action", marker: (env) => seeded(env)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      const hits = await as(env, env.actor.tenantId, "fo_cashier", env.actor.branchId, (db) => searchPatients(db, v.name));
      return { attempts: { search: hits.length ? "done" : "not_seen" }, body: plain(hits) };
    } },
);
