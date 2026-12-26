// Pesan (UX-17, PR-28, T-090): the inbox list, one thread, Templat, Nomor, the Meta webhook route and the actions. Each run seeds in B a
// connected WABA (mock Graph port, recorded fixtures), synced templates and a conversation from a webhook-delivered message whose body and
// contact name are secrets; then runs as the caller's own staff: B's conversation, messages, templates and numbers are absent from the
// lists, B's thread is not found, a webhook status from the caller's number for B's message is dropped (not found), and every write on B's
// conversation (reply, template, assign, close) or B's templates is refused. As B's staff (positive control) everything succeeds.
// T-091: B's conversation is matched to a patient; each action run delivers a fresh inbound message to B and the caller tries to flag it as a
// complaint (PR-43 inbox flag): refused as another tenant, done as B (the positive control).
// T-094 (PR-31): B's patient has a phone; each action run tries to queue a care reminder to B's patient with B's template — refused as another
// tenant (the patient and template are B's), done as B; the outbound backlog never counts B's rows for the caller.
// T-095 (PR-69): B's patient has a booked appointment with a sent reminder; a Konfirmasi reply delivered through the caller's own number,
// quoting B's reminder, never confirms B's appointment (the route resolves the caller's tenant); through B's own number (positive) it does,
// once per seed (the appointment then stays confirmed, so later positive runs see "confirmed").
// Synthetic data (MIG-2); no network (DEC-082).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { inboundButton, inboundImage, inboundText, statusEvent } from "../../../src/modules/messaging/inbox/fixtures";
import {
  inboxList, inboxPage, inboxThread, receiveMetaWebhook, sendInboxMessage, syncTemplates, templateList, updateConversation,
} from "../../../src/modules/messaging/inbox/inbox";
import { mockInboxPort, mockMetaAppSecret, signMeta } from "../../../src/modules/messaging/inbox/mock";
import { openMessagePhoto } from "../../../src/modules/messaging/inbox/media";
import { addNote, chatNotes, quickReplies, saveQuickReply } from "../../../src/modules/messaging/inbox/replies";
import { book } from "../../../src/modules/scheduling/booking/booking";
import { flagMessage } from "../../../src/modules/messaging/inbox/flag";
import { publish } from "../../../src/modules/catalog/catalog";
import { enqueueOutbound, outboundBacklog } from "../../../src/modules/messaging/outbound/outbound";
import { mockWabaGraphPort } from "../../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, messageCounts, revokeWaba, startWabaSignup, wabaStatus } from "../../../src/modules/messaging/waba/waba";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, expectLive, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });

type CaseRole = "owner" | "fo_cashier" | "marketing";
const accOf = new Map<string, { acc: string; staffId: string }>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole) {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.psn90.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Pesan ${role} ${tenantId}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role === "fo_cashier") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(k, { acc, staffId });
  return { acc, staffId };
}
async function as<T>(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  const m = await member(env, tenantId, branchId, role);
  const ctx = await resolveContext(env.app, m.acc, { tenantId, actingRole: role, activeBranchId: role === "fo_cashier" ? branchId : undefined });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);

// One WABA per tenant (both actor and victim need one: the webhook case delivers from the caller's own number).
type Wa = { metaWabaId: string; pn: string };
const wabas = new Map<string, Wa>();
let seq = 0;
async function waba(env: IsolationEnv, tenantId: string, branchId: string): Promise<Wa> {
  const known = wabas.get(tenantId);
  // still live? (the settings cases may have revoked it for their own seed)
  if (known && (await env.owner.query(`select 1 from waba_routes where phone_number_id = $1 and active`, [known.pn])).rowCount) return known;
  if (known) seeds.delete(tenantId);
  // another case file's live WABA for this tenant (one live WABA per tenant): revoke it first
  const live = (await env.owner.query(`select id from waba_accounts where tenant_id = $1 and state <> 'revoked'`, [tenantId])).rows[0];
  if (live) await as(env, tenantId, branchId, "owner", (db) => revokeWaba(db, live.id, "manual"));
  const g = mockWabaGraphPort();
  const { wabaId } = await as(env, tenantId, branchId, "owner", (db) => startWabaSignup(db, crypto.randomUUID(), { onboardingChannel: "cloud_api" }));
  // a distinct recorded Meta WABA per tenant (the Meta id is unique while live)
  // a recorded Meta WABA no other tenant holds live (the Meta id is unique while live)
  const taken = new Set((await env.owner.query(`select meta_waba_id from waba_accounts where state <> 'revoked' and meta_waba_id is not null`)).rows.map((r) => r.meta_waba_id as string));
  const code = (["code-unverified", "code-unverified-2", "code-verified", "code-verified-2"] as const)
    .find((c) => !taken.has({ "code-unverified": "100000000000001", "code-unverified-2": "100000000000005", "code-verified": "100000000000002", "code-verified-2": "100000000000004" }[c]))!;
  await as(env, tenantId, branchId, "owner", (db) => completeWabaSignup(db, wabaId, code, { port: g }));
  const pn = `8${String(Date.now()).slice(-9)}${++seq}`;
  await as(env, tenantId, branchId, "owner", (db) => addWaNumber(db, crypto.randomUUID(), wabaId, { branchId, phoneNumber: `+62814${String(1000000 + seq)}`, phoneNumberId: pn }, { port: g }));
  await as(env, tenantId, branchId, "owner", (db) => syncTemplates(db));
  const metaWabaId = (await env.owner.query(`select meta_waba_id from waba_accounts where id = $1`, [wabaId])).rows[0].meta_waba_id as string;
  const w = { metaWabaId, pn };
  wabas.set(tenantId, w);
  return w;
}
const deliver = (env: IsolationEnv, body: unknown) => {
  const raw = JSON.stringify(body);
  return receiveMetaWebhook(env.app, raw, signMeta(mockMetaAppSecret()!, raw));
};
// B's seed: a conversation from a delivered message (secret body and name) and one outbound message (its provider id).
type Seed = { conversation: string; body: string; name: string; outId: string; template: string; from: string; wabaMeta: string; pn: string; patient: string;
  version: string; fo: string };
// T-095: a fresh booked appointment of B's patient with a sent, unanswered H-1 reminder for each run (the positive control answers its own;
// the negative run must face an unanswered one, or "nothing changed" would prove nothing). Written as the owner: the scan and dispatch are
// covered by tests/crm/reminders.test.ts; this case covers only the cross-tenant reply.
let remSeq = 0;
async function freshReminder(env: IsolationEnv, v: Seed) {
  const t = env.victim.tenantId;
  const start = new Date(Date.now() + (30 + ++remSeq) * 86_400_000);
  const appointment = (await env.owner.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at,
      state, channel, created_by, created_as) values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $5, 'fo_cashier') returning id`,
    [t, env.victim.branchId, v.patient, v.version, v.fo, start, new Date(start.getTime() + 1_800_000)])).rows[0].id as string;
  const out = (await env.owner.query(`select public.outbound_enqueue_do($1, $2, 'care_reminder', $3, $4, $5, 'appointment', $6, current_date, null, null, now()) id`,
    [t, `reminder:${appointment}:h1`, v.patient, env.victim.branchId, v.template, appointment])).rows[0].id as string;
  const wamid = `wamid.ISOREM${Date.now()}${remSeq}`;
  await env.owner.query(`update outbound_messages set state = 'sending', claimed_at = now(), attempt_count = 1 where id = $1`, [out]);
  await env.owner.query(`select outbound_complete($1, $2, null, now())`, [out, wamid]);
  await env.owner.query(`insert into appointment_reminders (tenant_id, branch_id, appointment_id, patient_id, kind, outbound_id, due_at)
    values ($1, $2, $3, $4, 'h1', $5, now())`, [t, env.victim.branchId, appointment, v.patient, out]);
  await expectLive(env, "B's unanswered reminder of a booked appointment", `exists (select 1 from appointment_reminders r join appointments a on a.id = r.appointment_id
    where r.appointment_id = $1 and r.reply is null and a.state = 'booked')`, [appointment]);
  return { appointment, wamid };
}
const seeds = new Map<string, Seed>();
async function victim(env: IsolationEnv, pool: import("pg").Pool): Promise<Seed> {
  const t = env.victim.tenantId;
  const w = await waba(env, t, env.victim.branchId);
  const known = seeds.get(t);
  if (known) return known;
  const from = `6285${String(Date.now()).slice(-8)}`;
  const body = `Pesan rahasia ${t}`;
  const name = `Kontak Rahasia ${t}`;
  const raw = JSON.stringify(inboundText({ wabaId: w.metaWabaId, phoneNumberId: w.pn }, { id: `wamid.ISO${Date.now()}`, from, name, text: body, at: Math.floor(Date.now() / 1000) }));
  await receiveMetaWebhook(pool, raw, signMeta(mockMetaAppSecret()!, raw));
  const conversation = (await env.owner.query(`select id from conversations where tenant_id = $1 and contact_wa_id = $2`, [t, from])).rows[0].id as string;
  const outId = `wamid.ISOOUT${Date.now()}`;
  await sendInboxMessage((fn) => as(env, t, env.victim.branchId, "fo_cashier", fn), crypto.randomUUID(), conversation, { kind: "text", body: "Balasan B" },
    { port: { ...mockInboxPort(), sendMessage: async () => ({ providerMessageId: outId }) } });
  // the live WABA's template (another case file may have left a revoked WABA with the same template name — T-096)
  const template = (await env.owner.query(`select x.id from wa_templates x join waba_accounts w on w.tenant_id = x.tenant_id and w.id = x.waba_id
      where x.tenant_id = $1 and x.name = 'pengingat_janji' and w.state <> 'revoked'`, [t])).rows[0].id as string;
  // T-091: a patient for the conversation (a flag needs a matched conversation)
  const fo = await member(env, t, env.victim.branchId, "fo_cashier");
  const pid = (await env.owner.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation,
       education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Pesan Rahasia', '1990-01-01', 'female', 'nik', 'v1.1.aa.bb.cc',
       substr(md5(random()::text) || md5(random()::text), 1, 43), 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`, [t, env.victim.branchId, fo.staffId])).rows[0].id as string;
  await as(env, t, env.victim.branchId, "fo_cashier", (db) => updateConversation(db, conversation, { action: "match", patientId: pid, reason: "nomor_baru" }));
  // T-094: the patient's phone (an outbound reminder needs one)
  await env.owner.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t, pid, `+${from}`]);
  // T-095: a booked appointment of B's patient with a sent H-1 reminder (rows written as the owner: the scan and dispatch are covered by
  // tests/crm/reminders.test.ts; this case covers only the cross-tenant reply)
  // a service version of B's own (the catalog versions are tenant rows; no other case's seed is relied on)
  const version = (await as(env, t, env.victim.branchId, "owner", (db) => publish(db as never, { kind: "service", code: `PS-${t.slice(0, 6).toUpperCase()}` }, {
    name: "Layanan Pesan Rahasia", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1, category: "facial", prep_min: 0, treatment_min: 30,
    buffer_min: 0, indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan uji isolasi pesan"))).versionId;
  const s = { conversation, body, name, outId, template, from, wabaMeta: w.metaWabaId, pn: w.pn, patient: pid, version, fo: fo.staffId };
  seeds.set(t, s);
  env.victimSecret(body);
  env.victimSecret(name);
  env.victimSecret(conversation);
  env.victimSecret(from);
  return s;
}
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const notFound = (e: unknown) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e));
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const seeded = (env: IsolationEnv) => seeds.get(env.victim.tenantId);

export default defineCases(
  { kind: "route", id: "/pesan", expect: "filtered", marker: (env) => seeded(env)?.name ?? "",
    async run(env) {
      await victim(env, env.app);
      return ok({ fo: await asMine(env, "fo_cashier", (db) => inboxList(db)), owner: await asMine(env, "owner", (db) => inboxList(db)),
        // T-094: the outbound backlog counts only the caller's rows (counts carry no marker; the rows' ids are checked in the action case)
        backlog: await asMine(env, "owner", (db) => outboundBacklog(db)) });
    } },
  { kind: "route", id: "/pesan/[id]", expect: "not-found", marker: (env) => seeded(env)?.body ?? "",
    async run(env) {
      const v = await victim(env, env.app);
      return asMine(env, "fo_cashier", (db) => inboxThread(db, v.conversation).then(ok, notFound));
    } },
  { kind: "route", id: "/pesan/templat", expect: "filtered", marker: (env) => seeded(env)?.template ?? "",
    async run(env) {
      await victim(env, env.app);
      return ok({ mk: await asMine(env, "marketing", (db) => templateList(db)) });
    } },
  { kind: "route", id: "/pesan/nomor", expect: "filtered", marker: (env) => wabas.get(env.victim.tenantId)?.pn ?? "",
    async run(env) {
      await victim(env, env.app);
      // VW-7: the sent messages per month are the caller's own; B has at least one, so B's total differs from what B's rows add up to elsewhere
      const counts = await asMine(env, "owner", (db) => messageCounts(db));
      const mine = Number((await env.owner.query(`select count(*) n from messages where tenant_id = $1 and direction = 'out' and sent_via = 'cloud_api'
        and status in ('sent','delivered','read') and sent_at > now() - interval '28 days'`, [env.actor.tenantId])).rows[0].n);
      if (counts.reduce((a, c) => a + c.sent, 0) !== mine) throw new Error("VW-7 isolation: the counts are not the caller's own rows");
      return ok({ owner: await asMine(env, "owner", (db) => wabaStatus(db)) });
    } },
  // VW-4: a photo B's patient sent. Another clinic's staff never open it, and nothing is fetched, stored or written down for B; B's own staff do.
  { kind: "route", id: "/pesan/foto/[id]#route", expect: "not-found", marker: (env) => seeded(env)?.conversation ?? "",
    async run(env) {
      const v = await victim(env, env.app);
      const id = `wamid.ISOFOTO${Date.now()}${Math.floor(Math.random() * 1e6)}`;
      const raw = JSON.stringify(inboundImage({ wabaId: v.wabaMeta, phoneNumberId: v.pn }, { id, from: v.from, mediaId: String(Date.now()), at: Math.floor(Date.now() / 1000) }));
      await receiveMetaWebhook(env.app, raw, signMeta(mockMetaAppSecret()!, raw));
      await expectLive(env, "B's photo message", `exists (select 1 from messages where provider_message_id = $1 and direction = 'in')`, [id]);
      const message = (await env.owner.query(`select id from messages where provider_message_id = $1`, [id])).rows[0].id as string;
      const res = await openMessagePhoto((fn) => asMine(env, "owner", fn), message, { port: mockInboxPort() })
        .then((f) => ({ status: 200, body: { conversation: v.conversation, bytes: f.bytes.length } }), notFound);
      const kept = (await env.owner.query(`select 1 from message_media where message_id = $1`, [message])).rowCount;
      if (res.status === 404 && kept) throw new Error("VW-4 isolation: another clinic's request stored B's photo");
      return res;
    } },
  // The webhook resolves the tenant from the delivering number: B's own number advances B's message (positive control); the caller's number
  // reporting B's message is dropped (tenant_mismatch) and B's message keeps its status.
  { kind: "route", id: "/api/v1/webhooks/meta#route", expect: "not-found", marker: (env) => seeded(env)?.outId ?? "",
    async run(env) {
      const v = await victim(env, env.app);
      const own = env.actor.tenantId === env.victim.tenantId;
      const w = await waba(env, env.actor.tenantId, env.actor.branchId);
      // a status B has not seen yet (own: delivered; the caller: read), so the run is never answered as a duplicate
      const a = await deliver(env, statusEvent({ wabaId: w.metaWabaId, phoneNumberId: w.pn }, { id: v.outId, status: own ? "delivered" : "read", to: "6280000000000", at: Math.floor(Date.now() / 1000) }));
      // T-095: a Konfirmasi quoting B's reminder through the caller's number: B's appointment must stay booked unless the caller is B
      {
        const r = await freshReminder(env, v);
        const look = async () => (await env.owner.query(`select a.state, r.reply from appointments a join appointment_reminders r on r.appointment_id = a.id
          where a.id = $1`, [r.appointment])).rows[0] as { state: string; reply: string | null };
        const was = await look();
        await deliver(env, inboundButton({ wabaId: w.metaWabaId, phoneNumberId: w.pn }, { id: `wamid.ISOREP${Date.now()}${Math.floor(Math.random() * 1e6)}`,
          from: v.from, text: "Konfirmasi", contextId: r.wamid, at: Math.floor(Date.now() / 1000) }));
        const now = await look();
        // another tenant's reply changes nothing of B's; B's own reply leaves it answered and confirmed
        if (!own && JSON.stringify(now) !== JSON.stringify(was)) throw new Error(`T-095 isolation: B's reminder changed by another tenant's reply`);
        if (own && (now.state !== "confirmed" || now.reply !== "confirm")) throw new Error(`T-095 isolation: B's own reply did not confirm (${now.state})`);
      }
      if (a.outcomes[0] === "dropped") return { status: 404, body: null };
      const st = (await env.owner.query(`select status from messages where provider_message_id = $1`, [v.outId])).rows[0].status as string;
      return { status: 200, body: { message: v.outId, status: st, own } };
    } },
  // VF-1: B's quick replies, B's chat found by its number, a note on it, and Buat Janji with B's ids.
  { kind: "route", id: "/pesan/balasan", expect: "filtered", marker: (env) => `Balasan Rahasia ${env.victim.tenantId.slice(0, 8)}`,
    async run(env) {
      const title = `Balasan Rahasia ${env.victim.tenantId.slice(0, 8)}`;
      const has = (await env.owner.query(`select 1 from quick_replies where tenant_id = $1 and title = $2`, [env.victim.tenantId, title])).rowCount;
      if (!has) await as(env, env.victim.tenantId, env.victim.branchId, "owner", (db) => saveQuickReply(db, crypto.randomUUID(), { branchId: null, title, body: "Isi rahasia", active: true }));
      return ok(await asMine(env, "fo_cashier", (db) => quickReplies(db)));
    } },
  { kind: "action", id: "app/(app)/pesan/search-action", marker: (env) => seeded(env)?.conversation ?? "",
    async run(env) {
      const v = await victim(env, env.app);
      // a linked chat goes by the patient's name, a stranger's by the name he gave himself
      const shown = (await env.owner.query(`select p.full_name from conversations c join patients p on p.id = c.patient_id where c.id = $1`, [v.conversation])).rows[0]?.full_name ?? v.name;
      const [number, name] = [await asMine(env, "fo_cashier", (db) => inboxPage(db, { search: v.from })), await asMine(env, "fo_cashier", (db) => inboxPage(db, { search: shown }))];
      const found = (l: typeof number) => (l.conversations.some((x) => x.id === v.conversation) ? "done" : "not_seen");
      return { attempts: { number: found(number), name: found(name) }, body: JSON.parse(JSON.stringify({ number, name })) };
    } },
  { kind: "action", id: "app/(app)/pesan/answer-actions", marker: (env) => seeded(env)?.conversation ?? "",
    async run(env) {
      const v = await victim(env, env.app);
      const k = () => crypto.randomUUID();
      const reply = (await env.owner.query(`select id, version from quick_replies where tenant_id = $1 limit 1`, [env.victim.tenantId])).rows[0]
        ?? { id: await as(env, env.victim.tenantId, env.victim.branchId, "owner", (db) => saveQuickReply(db, k(), { branchId: null, title: "Milik B", body: "Isi rahasia", active: true })), version: 1 };
      const attempts = {
        note: await outcome(asMine(env, "fo_cashier", (db) => addNote(db, k(), v.conversation, "Catatan lintas klinik"))),
        notes: await outcome(asMine(env, "fo_cashier", (db) => chatNotes(db, v.conversation))),
        reply: await outcome(asMine(env, "owner", (db) => saveQuickReply(db, k(), { id: reply.id, version: reply.version, branchId: null, title: "Balasan diambil", body: "Isi lain", active: true }))),
      };
      // a time of B is never booked by another clinic (as B itself the made-up branch has no hours, so this is not a positive control)
      const booked = await outcome(asMine(env, "fo_cashier", (db) => book(db, k(), { patientId: v.patient, branchId: env.victim.branchId, versionId: v.version, startsAt: new Date(Date.now() + 86_400_000), channel: "whatsapp" })));
      if (booked === "done") throw new Error("VF-1 isolation: another clinic booked for B");
      return { attempts, body: { ...attempts, conversation: attempts.note === "done" ? v.conversation : null } };
    } },
  {
    kind: "action",
    id: "app/(app)/pesan/actions",
    marker: (env) => seeded(env)?.conversation ?? "",
    async run(env) {
      const v = await victim(env, env.app);
      await expectLive(env, "B's open conversation", `exists (select 1 from conversations where id = $1 and state = 'open')`, [v.conversation]);
      const fo = await member(env, env.actor.tenantId, env.actor.branchId, "fo_cashier");
      const k = () => crypto.randomUUID();
      const port = mockInboxPort();
      // T-091: a fresh unflagged inbound message in B's conversation each run (HYG-010 N-1)
      const inId = `wamid.ISOFLAG${Date.now()}${Math.floor(Math.random() * 1e6)}`;
      const inRaw = JSON.stringify(inboundText({ wabaId: v.wabaMeta, phoneNumberId: v.pn }, { id: inId, from: v.from, text: `Keluhan rahasia ${inId}`, at: Math.floor(Date.now() / 1000) }));
      await receiveMetaWebhook(env.app, inRaw, signMeta(mockMetaAppSecret()!, inRaw));
      const inMsg = (await env.owner.query(`select id from messages where provider_message_id = $1`, [inId])).rows[0].id as string;
      await expectLive(env, "B's unflagged inbound message", `exists (select 1 from messages m where m.id = $1 and m.direction = 'in'
        and not exists (select 1 from complaint_tasks t where t.message_id = m.id and t.state <> 'resolved'))`, [inMsg]);
      const attempts = {
        reply: await outcome(sendInboxMessage((fn) => asMine(env, "fo_cashier", fn), k(), v.conversation, { kind: "text", body: "Coba lintas" }, { port })),
        template: await outcome(sendInboxMessage((fn) => asMine(env, "fo_cashier", fn), k(), v.conversation, { kind: "template", templateId: v.template, params: ["A", "B"] }, { port })),
        assign: await outcome(asMine(env, "fo_cashier", (db) => updateConversation(db, v.conversation, { action: "assign", staffId: fo.staffId }))),
        // reversible: the positive control unassigns again so the next run finds B's conversation unassigned
        unassign: await outcome(asMine(env, "fo_cashier", (db) => updateConversation(db, v.conversation, { action: "unassign" }))),
        // T-091: the complaint flag on B's fresh inbound message
        flag: await outcome(asMine(env, "fo_cashier", (db) => flagMessage(db, k(), inMsg, { kind: "klinis", triage: "kuning", summary: "Keluhan isolasi pesan" }))),
        // T-094: a care reminder to B's patient with B's template
        outbound: await outcome(asMine(env, "fo_cashier", (db) => enqueueOutbound(db, k(), { purpose: "care_reminder", patientId: v.patient,
          templateId: v.template, sourceKind: "appointment", sourceId: crypto.randomUUID() }))),
      };
      return { attempts, body: { ...attempts, conversation: attempts.reply === "done" ? v.conversation : null } };
    },
  },
);
