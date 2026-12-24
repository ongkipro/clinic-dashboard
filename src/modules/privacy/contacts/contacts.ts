// Data of people who are not patients (ACCESS-12, -13, -30; migration 0228): the inbox and the lead page pass a request on, the privacy officer
// clears, holds, declines or answers it. The database decides authority, what may be cleared and the report; this file adds the keyed mark of
// the number, which the database cannot compute. Commands go through runCommand; ids and codes only in its body.
import type pg from "pg";
import { CommandError, type ErrorCode, type Json, runCommand } from "../../../lib/command";
import { blindIndex } from "../../../lib/keys/envelope";
import { ensureTenantKeys, EncryptionUnavailableError, kekRing, tenantKeys } from "../../../lib/keys/runtime";
import { formatPhone } from "../../../lib/phone";

const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_GATE_CLOSED"]);
export class ContactError extends CommandError {
  constructor(code: ErrorCode, readonly reason?: string) {
    super(code);
  }
}
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CommandError) throw e;
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new ContactError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}
async function command<T extends Json>(db: pg.ClientBase, command: string, key: string, body: Record<string, Json>, sql: string, args: unknown[]): Promise<T> {
  const out = await call(() => runCommand<T>(db, { command, key, body }, async (c) => (await c.query(sql, args)).rows[0].r as T));
  if (!out.ok) throw out.error;
  return out.result;
}

// `expired`: cleared by time (0264), never asked for by the person.
export type ContactKind = "erase" | "question" | "expired";
export type ContactState = "open" | "held" | "cleared" | "declined" | "answered";
export type ContactRow = {
  id: string; kind: ContactKind; state: ContactState; asked_at: string; due_at: string; source: "lead" | "chat"; branch_name: string | null; created_by: string;
  decided_by: string | null; decided_at: string | null; reason_code: string | null; checked_method: string | null; told_channel: string | null;
  lead_count: number; conversation_count: number; message_count: number;
};
// `blocked`: why it cannot be cleared now. `phone`: null once cleared, or when nobody wrote one down.
export type ContactDetail = ContactRow & {
  lead_id: string | null; conversation_id: string | null; phone: string | null; blocked: "patient" | "complaint" | "processing" | null;
  now_leads: number; now_conversations: number; now_messages: number;
};

export const requestContactClearing = (db: pg.ClientBase, key: string, r: { kind: Exclude<ContactKind, "expired">; leadId?: string; conversationId?: string; askedAt: Date }) =>
  command<string>(db, "privacy.contact_request", key, { kind: r.kind, lead: r.leadId ?? null, conversation: r.conversationId ?? null, asked_at: r.askedAt.toISOString() },
    `select contact_clearing_request($1, $2, $3, $4) as r`, [r.kind, r.leadId ?? null, r.conversationId ?? null, r.askedAt]);

export async function contactRequests(db: pg.ClientBase): Promise<ContactRow[]> {
  return call(async () => (await db.query(`select contact_clearing_list(null) as r`)).rows[0].r as ContactRow[]);
}
export async function contactRequest(db: pg.ClientBase, id: string): Promise<ContactDetail> {
  return call(async () => (await db.query(`select contact_clearing_list($1) as r`, [id])).rows[0].r[0] as ContactDetail);
}

// The same person is recognised by a one-way mark under the clinic's own data key. No key yet: nobody was cleared, so there is no mark to meet;
// a clearing makes the key first (`make`), because a number is never cleared without its mark.
async function phoneMark(db: pg.ClientBase, phone: string, make = false): Promise<string | null> {
  const ring = kekRing();
  if (!ring) throw new EncryptionUnavailableError();
  const tenant = (await db.query(`select app_tenant_id() as t`)).rows[0].t as string;
  const keys = make ? await ensureTenantKeys(db, ring, tenant) : await tenantKeys(db, tenant);
  return keys ? blindIndex(ring, keys, "contact.removed", phone) : null;
}

export type ContactDecision =
  | { state: "cleared"; method: string; told: string; nothingOpen: boolean } | { state: "held" | "declined"; reason: string; told: string } | { state: "answered"; told: string };
/** `seen`: seenOf() of the request the officer had in front of them; an answer given meanwhile by somebody else is then not overwritten. */
export const seenOf = (r: { state: string; decided_at: string | null }) => `${r.state}|${r.decided_at ?? ""}`;
export async function decideContact(db: pg.ClientBase, key: string, id: string, d: ContactDecision, seen?: string): Promise<ContactState> {
  const body: Record<string, Json> = d.state === "cleared" ? { state: d.state, method: d.method, told: d.told, nothing_open: d.nothingOpen } : { ...d };
  if (seen) body.seen = seen;
  const out = await call(() => runCommand<ContactState>(db, { command: "privacy.contact_decide", key, body: { id, ...body } }, async (c) => {
    // The mark is made inside the command: a second press replays the answer and never reads the number again.
    const phone = d.state === "cleared" ? (await contactRequest(db, id)).phone : null;
    const p = d.state === "cleared" ? { ...body, phone_mark: phone && (await phoneMark(db, phone, true)) } : body;
    return (await c.query(`select contact_clearing_decide($1, $2::jsonb) as r`, [id, JSON.stringify(p)])).rows[0].r as ContactState;
  }));
  if (!out.ok) throw out.error;
  return out.result;
}

// Asked before a lead with this number is typed in (a person who asked to be removed is not approached again).
export async function askedToBeRemoved(db: pg.ClientBase, phone: string): Promise<boolean> {
  const mark = await phoneMark(db, phone);
  return mark !== null && (await call(async () => (await db.query(`select contact_do_not_contact($1) as r`, [mark])).rows[0].r as boolean));
}

// ── Clearing by time (ACCESS-12, -13; migrations 0264, 0334): off until the clinic's data officer sets a period; the person is told 3x24 hours before ──
export type NoticeOutcome = "told" | "unreachable" | "keep";
export type DueContact = {
  lead_id: string | null; conversation_id: string | null; last_contact_at: string; branch_name: string | null; leads: number; conversations: number; messages: number; files: number;
  blocked: "complaint" | "processing" | "asked" | null; outcome: Exclude<NoticeOutcome, "keep"> | null; channel: string | null; told_at: string | null; opens_at: string | null;
};
/** People who never became a patient, without contact for `months`; `active` false: they are only shown, nothing can be cleared. */
export const dueContacts = (db: pg.ClientBase) =>
  call(async () => (await db.query(`select contact_clearing_due() as r`)).rows[0].r as { active: boolean; months: number; rows: DueContact[] });
/** The number of one person who is due, to tell them; null while clearing by time is off or when nobody is due by this id. */
export const duePhone = (db: pg.ClientBase, c: { lead_id: string | null; conversation_id: string | null }) =>
  call(async () => (await db.query(`select contact_clearing_due_phone($1, $2) as r`, [c.lead_id, c.conversation_id])).rows[0].r as string | null);
type Who = { leadId?: string; conversationId?: string };
export const noticeContact = (db: pg.ClientBase, key: string, c: Who & { outcome: NoticeOutcome; channel: string; toldAt: Date }) =>
  command<string>(db, "privacy.contact_notice", key, { lead: c.leadId ?? null, conversation: c.conversationId ?? null, outcome: c.outcome, channel: c.channel, told_at: c.toldAt.toISOString() },
    `select contact_clearing_notice($1, $2, $3::jsonb) as r`, [c.leadId ?? null, c.conversationId ?? null, JSON.stringify({ outcome: c.outcome, channel: c.channel, told_at: c.toldAt.toISOString() })]);
/** `phone`: read before the clearing and returned once, for the message afterwards; null when a second press replays the answer. Never stored. */
export async function clearExpired(db: pg.ClientBase, key: string, c: Who & { nothingOpen: boolean }): Promise<{ id: string; phone: string | null }> {
  const phone = await duePhone(db, { lead_id: c.leadId ?? null, conversation_id: c.conversationId ?? null });
  const id = await command<string>(db, "privacy.contact_expire", key, { lead: c.leadId ?? null, conversation: c.conversationId ?? null, nothing_open: c.nothingOpen },
    `select contact_clearing_expire($1, $2, $3::jsonb) as r`, [c.leadId ?? null, c.conversationId ?? null, JSON.stringify({ nothing_open: c.nothingOpen })]);
  return { id, phone };
}

export type ClearingRule = { id: string; months: number | null; starts_on: string; responsible_name: string; responsible_on: string; set_at: string; set_by: string };
/** `months`: the period in force today, null = off. */
export const clearingRule = (db: pg.ClientBase) =>
  call(async () => (await db.query(`select contact_clearing_rule() as r`)).rows[0].r as { months: number | null; rules: ClearingRule[] });
export const setClearingRule = (db: pg.ClientBase, key: string, r: { months: number | null; from: string; responsible: string; responsibleOn: string }) => {
  const p = { months: r.months, from: r.from, responsible: r.responsible, responsible_on: r.responsibleOn };
  return command<string>(db, "privacy.contact_rule", key, p, `select contact_clearing_rule_set($1::jsonb) as r`, [JSON.stringify(p)]);
};

/** The clinic's own public facts for messages staff copy (0334). */
export type MessageFacts = { clinic: string; contact: string | null; site_slug: string | null; vendor: string | null; officer: string | null };
export const messageFacts = (db: pg.ClientBase, branchId: string | null) =>
  call(async () => (await db.query(`select clinic_message_facts($1) as r`, [branchId])).rows[0].r as MessageFacts);
/** The same facts in the words of a ready message (lib/ready-messages.ts). What the clinic has not filled in stays a visible blank. */
export type ReadyFacts = { clinic: string; contact: string; vendor: string; privacyLink: string | null; officer: string | null };
export async function readyFacts(db: pg.ClientBase, branchId: string | null = null, env: Partial<Record<string, string>> = process.env): Promise<ReadyFacts> {
  const f = await messageFacts(db, branchId);
  const host = env.BOOKING_HOST?.trim();
  return {
    clinic: f.clinic, contact: f.contact ? `WhatsApp ${formatPhone(f.contact)}` : "[isi: nomor WhatsApp klinik]", vendor: f.vendor ?? "KlinikMu", officer: f.officer,
    privacyLink: host && f.site_slug ? `https://${host}/${f.site_slug}/kebijakan-privasi` : null,
  };
}
