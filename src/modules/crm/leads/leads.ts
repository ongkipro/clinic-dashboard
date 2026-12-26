// CRM leads (PR-29, UX-18; T-092, migration 0107, DEC-104). Staff confirm each pipeline step; the definers check the fact behind it (an
// appointment, a checked-in visit, a real payment — Scenario PR-29 refuses converted without one) and decide who may read what (marketing
// masked without consent, the auditor always). A manual lead's contact name is sealed with the tenant DEK (`lead.contact`); a conversation
// lead shows the conversation's sealed name (`message.contact`). No plaintext contact reaches SQL, a log or an event.
import { createHash } from "node:crypto";
import type pg from "pg";
import { CommandError, runCommand, type Json } from "../../../lib/command";
import { decryptField, encryptField, newWrappedDek, type TenantKeys } from "../../../lib/keys/envelope";
import { keysOf, requireKekRing, tenantKeys } from "../../../lib/keys/runtime";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import type { LEAD_CONTACT_RESULTS, LEAD_LOST_REASONS, LEAD_SOURCES, LEAD_STAGES, CAMPAIGN_CHANNELS } from "../schema";
import { refusals } from "../../refusals";

export type LeadStage = (typeof LEAD_STAGES)[number];
export type LeadSource = (typeof LEAD_SOURCES)[number];
export type LostReason = (typeof LEAD_LOST_REASONS)[number];
export type ContactResult = (typeof LEAD_CONTACT_RESULTS)[number];
export type CampaignChannel = (typeof CAMPAIGN_CHANNELS)[number];

export class LeadError extends CommandError {}
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);
const { call } = refusals(LeadError, KNOWN);
const P_LEAD = "lead.contact";
const P_CONV = "message.contact";
const tenantOf = async (db: pg.ClientBase) => (await db.query(`select app_tenant_id() t`)).rows[0].t as string;
async function keys(db: pg.ClientBase, create: boolean): Promise<TenantKeys | null> {
  const tenantId = await tenantOf(db);
  const existing = await tenantKeys(db, tenantId);
  if (existing || !create) return existing;
  return keysOf(tenantId, (await call(() => db.query(`select version, wrapped from inbox_data_key_ensure($1)`, [newWrappedDek(requireKekRing(), tenantId, 1).wrapped]))).rows);
}
const dekRef = (sealed: string) => `dek:v${sealed.split(".")[1]}`;
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

async function sealedName(db: pg.ClientBase, name: string) {
  if (name.length < 2 || name.length > 120) throw new LeadError("ERR_INVALID_INPUT", "contact_name");
  const s = encryptField(requireKekRing(), (await keys(db, true))!, P_LEAD, name);
  return { contact_name_enc: s, contact_name_dek_ref: dekRef(s) };
}
// Two people who write the same number down at once: the second waits here and then sees the first.
const numberLock = (db: pg.ClientBase, phone: string) => db.query(`select pg_advisory_xact_lock(hashtextextended('lead_number:' || app_tenant_id()::text || $1, 0))`, [phone]);
/** Another open lead with this number that the actor may read. */
const numberTaken = async (db: pg.ClientBase, phone: string, except: string) =>
  (await leadPage(db, { search: phone })).leads.some((l) => l.id !== except && l.contact_phone === phone && l.stage !== "converted" && l.stage !== "lost");

export type NewLead = { source: LeadSource; conversationId?: string; patientId?: string; branchId?: string; campaignId?: string; /** a service of the price list (0577) */ wantedItemId?: string; contactName?: string; contactPhone?: string; /** refuse when this number already has an open lead the actor reads */ onePerNumber?: boolean;
  /** what the caller stores together with this lead (who brought her): in the fingerprint, so another choice under the same key is refused, not dropped */ beside?: Json };
export async function createLead(db: pg.ClientBase, key: string, n: NewLead) {
  await assertProductionGoLive(db);
  const p: Record<string, Json> = { source: n.source };
  if (n.conversationId) p.conversation_id = n.conversationId;
  if (n.patientId) p.patient_id = n.patientId;
  if (n.branchId) p.branch_id = n.branchId;
  if (n.campaignId) p.campaign_id = n.campaignId;
  if (n.wantedItemId) p.wanted_item_id = n.wantedItemId;
  if (n.contactPhone) p.contact_phone = n.contactPhone;
  const name = n.contactName?.trim();
  if (name) {
    Object.assign(p, await sealedName(db, name));
  }
  // the fingerprint never carries the ciphertext (a fresh IV per attempt) nor the name: a digest
  const body: Record<string, Json> = { ...p, contact_name_enc: null, contact_name_dek_ref: null, name_digest: name ? digest(name) : null, ...(n.beside !== undefined && { beside: n.beside }) };
  if (n.onePerNumber && n.contactPhone) await numberLock(db, n.contactPhone);
  const out = await call(() => runCommand<string>(db, { command: "lead_create", key, body },
    async (c) => (await c.query(`select lead_create($1, $2::jsonb) r`, [key, JSON.stringify(p)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  // Two people who write down the same caller at once made two leads. The lock lines them up; the refusal rolls this lead back.
  if (n.onePerNumber && n.contactPhone && !out.replayed && (await numberTaken(db, n.contactPhone, out.result))) throw new LeadError("ERR_VERSION_CONFLICT", "open_lead_same_number");
  return { leadId: out.result, replayed: out.replayed };
}

export type LeadUpdate =
  | { action: "assign"; staffId: string } | { action: "unassign" } | { action: "route"; branchId: string }
  | { action: "match"; patientId: string } | { action: "campaign"; campaignId: string | null }
  | { action: "wanted"; itemId: string | null };
export async function updateLead(db: pg.ClientBase, leadId: string, u: LeadUpdate) {
  await assertProductionGoLive(db);
  const p: Record<string, Json> = { action: u.action };
  if (u.action === "assign") p.staff_id = u.staffId;
  if (u.action === "route") p.branch_id = u.branchId;
  if (u.action === "match") p.patient_id = u.patientId;
  if (u.action === "campaign" && u.campaignId) p.campaign_id = u.campaignId;
  if (u.action === "wanted" && u.itemId) p.wanted_item_id = u.itemId;
  await call(() => db.query(`select lead_update($1, $2::jsonb)`, [leadId, JSON.stringify(p)]));
}
/** Ubah (0577): the name and the number of a lead as they should have been written down. The number of a chat stays the chat's. */
export async function correctLead(db: pg.ClientBase, leadId: string, c: { name: string; phone: string | null; onePerNumber: boolean }) {
  await assertProductionGoLive(db);
  const name = c.name.trim();
  if (c.phone && c.onePerNumber) await numberLock(db, c.phone);
  const { lead } = await leadGet(db, leadId);
  const phone = lead.conversation_id ? null : c.phone;
  if (lead.contact_name === name && (lead.conversation_id || lead.contact_phone === phone)) return; // pressed twice: no second line in the history
  if (phone && c.onePerNumber && phone !== lead.contact_phone && (await numberTaken(db, phone, leadId))) throw new LeadError("ERR_VERSION_CONFLICT", "open_lead_same_number");
  await call(async () => db.query(`select lead_update($1, $2::jsonb)`, [leadId, JSON.stringify({ action: "contact", ...(await sealedName(db, name)), contact_phone: phone })]));
}

export type StageChange =
  | { to: "contacted" } | { to: "booked"; appointmentId?: string } | { to: "arrived"; visitId?: string }
  | { to: "converted"; invoiceId?: string } | { to: "lost"; reason: LostReason; note?: string } | { to: "new" };
export async function setLeadStage(db: pg.ClientBase, key: string, leadId: string, s: StageChange) {
  await assertProductionGoLive(db);
  const p: Record<string, Json> = { to: s.to };
  if (s.to === "booked" && s.appointmentId) p.appointment_id = s.appointmentId;
  if (s.to === "arrived" && s.visitId) p.visit_id = s.visitId;
  if (s.to === "converted" && s.invoiceId) p.invoice_id = s.invoiceId;
  if (s.to === "lost") {
    p.reason = s.reason;
    if (s.note?.trim()) p.note = s.note.trim();
  }
  const body: Record<string, Json> = { lead_id: leadId, ...p, note: s.to === "lost" && s.note ? digest(s.note.trim()) : null };
  const out = await call(() => runCommand<string>(db, { command: "lead_stage_set", key, body },
    async (c) => (await c.query(`select lead_stage_set($1, $2::jsonb) r`, [leadId, JSON.stringify(p)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { stage: out.result as LeadStage, replayed: out.replayed };
}

/** Catat Kontak (0366): what came of a contact and the day to reach the person again (none takes the day away). A new lead becomes Dihubungi. */
export async function recordLeadContact(db: pg.ClientBase, key: string, leadId: string, c: { result: ContactResult; nextOn?: string; note?: string }) {
  await assertProductionGoLive(db);
  const note = c.note?.trim();
  const p: Record<string, Json> = { result: c.result, ...(c.nextOn ? { next_on: c.nextOn } : {}), ...(note ? { note } : {}) };
  const body: Record<string, Json> = { lead_id: leadId, ...p, note: note ? digest(note) : null };
  const out = await call(() => runCommand<string>(db, { command: "lead_contact_record", key, body },
    async (cl) => (await cl.query(`select lead_contact_record($1, $2, $3::jsonb) r`, [key, leadId, JSON.stringify(p)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { contactId: out.result, replayed: out.replayed };
}

export async function saveCampaign(db: pg.ClientBase, key: string, c: { id?: string; name?: string; code?: string; channel?: CampaignChannel; active?: boolean }) {
  await assertProductionGoLive(db);
  const p: Record<string, Json> = {};
  for (const [k, v] of Object.entries(c)) if (v !== undefined) p[k] = v as Json;
  const out = await call(() => runCommand<string>(db, { command: "campaign_save", key, body: p },
    async (cl) => (await cl.query(`select campaign_save($1, $2::jsonb) r`, [key, JSON.stringify(p)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { campaignId: out.result, replayed: out.replayed };
}

// ── Readers ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export type LeadRow = {
  id: string; branch_id: string | null; branch_name: string | null; source: LeadSource; campaign_id: string | null; campaign_name: string | null;
  /** the treatment asked for; null for the roles that read leads without names */ wanted_item_id: string | null; wanted_name: string | null;
  conversation_id: string | null; patient_id: string | null; patient_name: string | null; patient_mrn: string | null; contact_name: string | null;
  contact_phone: string | null; assignee_staff_id: string | null; assignee_name: string | null; stage: LeadStage; lost_reason: LostReason | null;
  lost_note: string | null; marketing_consent: boolean; consent_masked: boolean; first_response_at: string | null; contacted_at: string | null;
  booked_at: string | null; arrived_at: string | null; converted_at: string | null; lost_at: string | null; created_at: string;
  appointment_id: string | null; visit_id: string | null; converted_invoice_id: string | null; sla_minutes: number; response_minutes: number | null; sla_overdue: boolean;
  contact_next_on: string | null; contact_due: "late" | "today" | null; last_contact: { result: ContactResult; at: string } | null;
};
export type LeadDetail = LeadRow & { next_appointment_id: string | null; next_visit_id: string | null; next_invoice_id: string | null;
  contacts: { result: ContactResult; next_on: string | null; note: string | null; actor_name: string | null; at: string }[];
  events: { kind: string; from_stage: LeadStage | null; to_stage: LeadStage; reason: LostReason | null; actor_name: string | null; at: string }[] };
type Raw = Omit<LeadRow, "contact_name"> & { contact_name_enc: string | null; contact_name_source: "lead" | "conversation" | null };
function openName(k: TenantKeys | null, enc: string | null, source: "lead" | "conversation" | null): string | null {
  if (!k || !enc) return null;
  try {
    return decryptField(requireKekRing(), k, source === "conversation" ? P_CONV : P_LEAD, enc);
  } catch {
    return null;
  }
}
const strip = <T extends Raw>(k: TenantKeys | null, r: T) => {
  const { contact_name_enc: _e, contact_name_source: _s, ...rest } = r;
  void _e;
  void _s;
  return { ...rest, contact_name: openName(k, r.contact_name_enc, r.contact_name_source) };
};
export type LeadList = { role: string; can_write: boolean; now: string; sla_minutes: number; counts: Partial<Record<LeadStage, number>>; calls: { today: number; late: number }; /** new, unanswered and past the minutes of SET-20 */ late: number; total: number; leads: LeadRow[] };
async function opened(db: pg.ClientBase, read: () => Promise<pg.QueryResult>): Promise<LeadList> {
  const r = (await call(read)).rows[0].r as Omit<LeadList, "leads"> & { leads: Raw[] };
  const k = r.leads.some((x) => x.contact_name_enc) ? await keys(db, false) : null;
  return { ...r, leads: r.leads.map((x) => strip(k, x) as LeadRow) };
}
/** The first 200 of a view, for the homes that count them. */
export const leadList = (db: pg.ClientBase, stage = "open", scope = "all"): Promise<LeadList> => opened(db, () => db.query(`select lead_list($1, $2) r`, [stage, scope]));
export const LEAD_PAGE = 50;
/** One page of leads (0577), the late ones first. `search` (a name or a number) looks in every stage and leaves the filters aside; the names are sealed, so
 *  the server opens them and hands the database the leads that match. Refused for the roles that read leads without names. */
export async function leadPage(db: pg.ClientBase, i: { stage?: string; scope?: string; search?: string; branch?: string; page?: number }): Promise<LeadList> {
  const search = i.search?.trim() || null;
  let ids: string[] = [];
  if (search && /\p{L}/u.test(search)) {
    const rows = (await call(() => db.query(`select id, name_enc, source from lead_contact_names()`))).rows as { id: string; name_enc: string; source: "lead" | "conversation" }[];
    const k = rows.length ? await keys(db, false) : null;
    const want = search.toLocaleLowerCase("id-ID");
    // lazy: opens every name the person may read; a keyed index of name parts when a clinic has tens of thousands of leads
    ids = rows.filter((r) => openName(k, r.name_enc, r.source)?.toLocaleLowerCase("id-ID").includes(want)).map((r) => r.id);
  }
  return opened(db, () => db.query(`select lead_page($1, $2, $3, $4::uuid[], $5, $6, $7) r`, [i.stage ?? "open", i.scope ?? "all", search, ids, i.branch ?? null, LEAD_PAGE, Math.max(0, (i.page ?? 1) - 1) * LEAD_PAGE]));
}
export type LeadView = { role: string; can_write: boolean; me: string; now: string; lead: LeadDetail };
export async function leadGet(db: pg.ClientBase, leadId: string): Promise<LeadView> {
  const r = await call(async () => (await db.query(`select lead_get($1) r`, [leadId])).rows[0].r) as Omit<LeadView, "lead"> & { lead: Raw & Omit<LeadDetail, keyof LeadRow> };
  const k = r.lead.contact_name_enc ? await keys(db, false) : null;
  return { ...r, lead: strip(k, r.lead) as LeadDetail };
}
/** When the booked patient of a lead comes: the lead's own appointment, also after it was moved; once that one is cancelled, the next one made for the same
 *  patient since. Null when none is open. A role that may not read appointments (row level security) sees none. */
export const leadAppointment = async (db: pg.ClientBase, appointmentId: string) => ((await db.query(`with recursive c as (
    select id, starts_at, state, rescheduled_to from appointments where id = $1
    union all select a.id, a.starts_at, a.state, a.rescheduled_to from appointments a join c on a.id = c.rescheduled_to)
  select id, starts_at from (
    select id, starts_at, 0 as later from c where state in ('held','booked','confirmed','arrived')
    union all select a.id, a.starts_at, 1 from appointments a join appointments o on o.tenant_id = a.tenant_id and o.patient_id = a.patient_id and a.created_at > o.created_at
     where o.id = $1 and a.state in ('held','booked','confirmed','arrived') and exists (select 1 from c where state = 'cancelled')) x order by later, starts_at limit 1`, [appointmentId])).rows[0] as { id: string; starts_at: Date } | undefined) ?? null;
/** Rekap Hari Ini (0366): counts of today per person, no lead names. CS and BC their own row, a manager the own branch, the owner all. */
export type LeadRecap = { role: string; day: string; branch_name: string | null; people: { staff_id: string; name: string; created: number; contacted: number; answered: number;
  no_answer: number; call_again: number; booked: number; arrived: number; converted: number; lost: number }[] };
export const leadRecap = (db: pg.ClientBase) => call(async () => (await db.query(`select lead_day_recap() r`)).rows[0].r as LeadRecap);
export type CampaignList = { role: string; can_manage: boolean; campaigns: { id: string; name: string; code: string; channel: CampaignChannel; active: boolean; leads: number }[] };
export const campaignList = (db: pg.ClientBase) => call(async () => (await db.query(`select campaigns_list() r`)).rows[0].r as CampaignList);
