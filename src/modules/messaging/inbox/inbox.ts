// The Pesan inbox (PR-28, TD-22, TD-24, TD-25 part, W-05, W-10; T-090, migration 0105, DEC-102). The webhook intake verifies Meta's
// signature against the mock app secret, parses the event, seals the raw JSON, the contact name and the body with the tenant DEK
// (`message.webhook_raw`, `message.contact`, `message.body`) and hands ids, codes and ciphertext to the definers on an unbound connection.
// Staff send through the mock port in three steps (queue, port, record: sendInboxMessage). No plaintext body reaches SQL, a log, an event or an audit row.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type pg from "pg";
import { CommandError, runCommand, type ErrorCode, type Json } from "../../../lib/command";
import { decryptField, encryptField, newWrappedDek, type KekRing, type TenantKeys, type WrappedDek } from "../../../lib/keys/envelope";
import { EncryptionUnavailableError, kekRing } from "../../../lib/keys/runtime";
import { bindDeployEnv } from "../../payments/payments";
import { assertProductionGoLive, deployEnv } from "../../vendor/profile/profile";
import { MAX_WEBHOOK_BYTES, mockInboxPort, mockMetaAppSecret, verifyMeta } from "./mock";
import { sendFailureOf, type InboxPort, type SendFailure, type SendInput } from "./port";
import { whatsappConfig } from "../cloud/config";

export class InboxError extends CommandError {
  constructor(code: ErrorCode, readonly reason?: string) {
    super(code);
  }
}
const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT", "ERR_NOT_AVAILABLE", "ERR_GATE_CLOSED"]);
export async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CommandError) throw e;
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new InboxError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}
const P_BODY = "message.body";
const P_CONTACT = "message.contact";
const P_RAW = "message.webhook_raw";
let defaultPort: InboxPort | null = null;
const portOr = (p?: InboxPort) => p ?? (defaultPort ??= mockInboxPort());

function ring(): KekRing {
  const r = kekRing();
  if (!r) throw new EncryptionUnavailableError();
  return r;
}
function keysOf(tenantId: string, rows: { version: number; wrapped: string; is_current?: boolean }[]): TenantKeys | null {
  if (!rows.length) return null;
  const deks: WrappedDek[] = rows.map((r) => ({ tenantId, version: r.version, wrapped: r.wrapped }));
  const cur = rows.find((r) => r.is_current !== false) ?? rows[rows.length - 1];
  return { tenantId, current: deks.find((d) => d.version === cur.version)!, byVersion: (v) => deks.find((d) => d.version === v) };
}
const dekRef = (sealed: string) => `dek:v${sealed.split(".")[1]}`;
const tenantOf = async (db: pg.ClientBase) => (await db.query(`select app_tenant_id() t`)).rows[0].t as string;

// The staff side's keys (any inbox or template role creates version 1 when missing; r1 P1-1).
async function staffKeys(db: pg.ClientBase, create: boolean): Promise<TenantKeys | null> {
  const tenantId = await tenantOf(db);
  const existing = keysOf(tenantId, (await db.query(`select version, wrapped, is_current from tenant_data_keys_for()`)).rows);
  if (existing || !create) return existing;
  const candidate = newWrappedDek(ring(), tenantId, 1);
  return keysOf(tenantId, (await call(() => db.query(`select version, wrapped from inbox_data_key_ensure($1)`, [candidate.wrapped]))).rows);
}
// The webhook side's keys (unbound; the routed tenant only).
async function webhookKeys(db: pg.ClientBase, tenantId: string): Promise<TenantKeys> {
  const r = ring();
  let keys = keysOf(tenantId, (await db.query(`select version, wrapped, is_current from inbox_webhook_keys($1)`, [tenantId])).rows);
  if (!keys) keys = keysOf(tenantId, (await db.query(`select version, wrapped, is_current from inbox_webhook_keys($1, $2)`,
    [tenantId, newWrappedDek(r, tenantId, 1).wrapped])).rows);
  if (!keys) throw new Error("tenant data key was not stored");
  return keys;
}

// ── Webhook intake (TD-22) ────────────────────────────────────────────────────────────────────────────────────────

type Parsed =
  | { kind: "message"; phoneNumberId: string; providerEventId: string; contactWaId: string; contactName: string | null; direction: "in" | "out";
      sentVia: "cloud_api" | "business_app"; msgKind: "text" | "media"; body: string | null; mediaMetaId: string | null; mediaMimeType: string | null; at: Date;
      replyAction?: ReplyAction | null; contextMessageId?: string | null; stop?: boolean; raw: string }
  | { kind: "status"; phoneNumberId: string; providerEventId: string; target: string; status: "sent" | "delivered" | "read" | "failed"; at: Date; raw: string }
  // the stop / start button for promotions in WhatsApp itself (0263); Meta gives it no id, so its own is a keyed hash of its fields
  | { kind: "preference"; phoneNumberId: string; providerEventId: string; contactWaId: string; value: "stop" | "resume"; at: Date }
  // an event Meta sent in a shape that can never be stored (HYG-AUDIT-118): kept as a refused receipt, and the rest of the delivery goes on
  | { kind: "refused"; of: EventKind; phoneNumberId: string; providerEventId: string };
type EventKind = "message" | "status" | "preference";
const DIGITS = /^[1-9][0-9]{7,14}$/;
// Meta's message id: visible ASCII. Anything else (a NUL, a lone surrogate) could not be stored in the refused receipt either, and would make Meta
// redeliver the whole batch for ever.
const EVENT_ID = /^[\x21-\x7e]{1,200}$/;
const eventId = (x: unknown) => typeof x === "string" && EVENT_ID.test(x);
// T-095 (PR-69, plan r1 P1-1): a reminder's quick-reply tap (template `button` or `interactive.button_reply`) or the same words typed. Only this
// code leaves the parser for the reply handler; the text itself is sealed like any message body (W-10).
export type ReplyAction = "confirm" | "reschedule";
export function replyActionOf(s: unknown): ReplyAction | null {
  const t = String(s ?? "").trim().toLowerCase().replace(/[\s_]+/g, " ");
  return t === "konfirmasi" ? "confirm" : t === "ubah jadwal" ? "reschedule" : null;
}
// P27 (rule 186): the whole message is BERHENTI or STOP (or names the promo). A longer sentence stays a normal message a person reads.
export const isStop = (s: unknown) => /^(berhenti|stop)( (promo|promosi))?$/.test(String(s ?? "").toLowerCase().replace(/[^a-z]+/g, " ").trim());
const at = (s: unknown) => {
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0 || n > 253_402_300_799) throw new Error("bad timestamp"); // up to the year 9999
  return new Date(n * 1000);
};
// A message type this inbox cannot show (or a media message without its id) is stored as a text with a fixed neutral body, so the staff see that
// something arrived, the conversation opens and the 24 h window counts. Nothing of the content is copied.
const UNSHOWN: Record<string, string> = {
  location: "[Lokasi: tidak dapat ditampilkan di sini]", contacts: "[Kartu kontak: tidak dapat ditampilkan di sini]",
  reaction: "[Reaksi: tidak dapat ditampilkan di sini]", media: "[Media: tidak dapat ditampilkan di sini]",
};
const UNSHOWN_OTHER = "[Pesan ini tidak dapat ditampilkan di sini]";
const MEDIA = ["image", "video", "audio", "document", "sticker"];
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted JSON, every field checked below
function contentOf(m: Record<string, any>) {
  const media = MEDIA.find((k) => m[k]);
  if (media && m[media].id != null && String(m[media].id)) {
    return { msgKind: "media" as const, body: m[media].caption != null ? String(m[media].caption) : null, mediaMetaId: String(m[media].id),
      mediaMimeType: String(m[media].mime_type ?? "") || null };
  }
  // a button or list reply carries its label as the text (button.text / button_reply.title / list_reply.title)
  const text = media ? "" : String(m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "");
  const type = media ? "media" : String(m.type ?? "");
  return { msgKind: "text" as const, body: text.trim() ? text : Object.hasOwn(UNSHOWN, type) ? UNSHOWN[type] : UNSHOWN_OTHER, mediaMetaId: null, mediaMimeType: null };
}
// Every event of one delivery (Meta batches several changes and messages into one POST). `secret` (the app secret) keys the id of a preference: a
// plain hash of a phone number and a time is guessed back by trying all numbers, and that receipt outlives the clearing of the person.
export function parseMetaWebhook(raw: string, secret: Buffer): Parsed[] {
  const e = JSON.parse(raw) as { object?: string; entry?: { changes?: { value?: Record<string, unknown> }[] }[] };
  if (e?.object !== "whatsapp_business_account" || !Array.isArray(e.entry)) throw new Error("not a WABA webhook");
  const out: Parsed[] = [];
  for (const entry of e.entry) for (const ch of entry.changes ?? []) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted JSON, every field checked below
    const v = (ch.value ?? {}) as Record<string, any>;
    const list = (x: unknown) => (Array.isArray(x) ? x : []);
    const incoming = list(v.messages);
    const echoes = list(v.message_echoes);
    const statuses = list(v.statuses);
    const preferences = list(v.user_preferences);
    if (!incoming.length && !echoes.length && !statuses.length && !preferences.length) continue; // a change without events (another webhook field)
    const pnid = String(v.metadata?.phone_number_id ?? "");
    if (!/^[0-9]{5,32}$/.test(pnid)) throw new Error("bad phone_number_id");
    const names = new Map<string, string>(list(v.contacts).map((c: { wa_id?: unknown; profile?: { name?: unknown } } | null) => [String(c?.wa_id), String(c?.profile?.name ?? "")]));
    // what the receipt keeps sealed: this one event as Meta would send it alone. A delivery can hold several people, and clearing one of them
    // (contact_clearing_apply) empties only that person's receipts.
    const alone = (list: string, m: unknown, who?: string) => JSON.stringify({ object: e.object, entry: [{ changes: [{ value: {
      metadata: v.metadata, ...(who && names.get(who) ? { contacts: [{ wa_id: who, profile: { name: names.get(who) } }] } : {}), [list]: [m] } }] }] });
    // one malformed event is refused by itself; its provider id is kept when it has one
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted JSON, every field checked below
    const each = (events: any[], of: EventKind, parse: (m: any) => Parsed) => {
      for (const m of events) {
        try {
          out.push(parse(m));
        } catch {
          out.push({ kind: "refused", of, phoneNumberId: pnid, providerEventId: (typeof m?.id === "string" && m.id.replace(/[^\x21-\x7e]/g, "").slice(0, 200)) || "unknown" });
        }
      }
    };
    each(incoming, "message", (m) => {
      const from = String(m.from ?? "");
      if (!DIGITS.test(from) || !eventId(m.id)) throw new Error("bad message");
      const content = contentOf(m);
      // a button's payload / a reply button's id, or the label, is the action (T-095); never for a media message, and a neutral text matches none
      const replyAction = content.msgKind === "media" ? null
        : replyActionOf(m.button?.payload ?? m.interactive?.button_reply?.id ?? content.body) ?? replyActionOf(content.body);
      return { kind: "message", phoneNumberId: pnid, providerEventId: m.id, contactWaId: from, contactName: names.get(from) || null, direction: "in",
        sentVia: "cloud_api", ...content, at: at(m.timestamp), replyAction, contextMessageId: eventId(m.context?.id) ? m.context.id : null,
        stop: content.msgKind === "text" && (isStop(m.button?.payload ?? m.interactive?.button_reply?.id) || isStop(content.body)), raw: alone("messages", m, from) };
    });
    each(echoes, "message", (m) => {
      const to = String(m.to ?? "");
      if (!DIGITS.test(to) || !eventId(m.id)) throw new Error("bad echo");
      const content = contentOf(m);
      return { kind: "message", phoneNumberId: pnid, providerEventId: m.id, contactWaId: to, contactName: null, direction: "out", sentVia: "business_app",
        ...content, at: at(m.timestamp), raw: alone("message_echoes", m) };
    });
    each(statuses, "status", (s) => {
      if (!eventId(s.id) || !["sent", "delivered", "read", "failed"].includes(s.status)) throw new Error("bad status");
      return { kind: "status", phoneNumberId: pnid, providerEventId: `${s.id}:${s.status}`, target: s.id, status: s.status, at: at(s.timestamp), raw: alone("statuses", s) };
    });
    // wa_id is missing for a person with a username whose number Meta does not share: nobody here can be matched, so it is refused by itself
    each(preferences, "preference", (u) => {
      const who = String(u.wa_id ?? "");
      if (!DIGITS.test(who) || u.category !== "marketing_messages" || !["stop", "resume"].includes(u.value)) throw new Error("bad preference");
      const id = createHmac("sha256", secret).update(["pref", pnid, who, u.value, Number(u.timestamp)].join("|"), "utf8").digest("hex");
      return { kind: "preference", phoneNumberId: pnid, providerEventId: `pref:${id}`, contactWaId: who, value: u.value, at: at(u.timestamp) };
    });
  }
  // an eventless delivery is not a webhook we act on: unsigned → a rejected receipt; signed → 400 (review r1 P2-2)
  if (!out.length) throw new Error("empty WABA webhook");
  return out;
}

export type WebhookAnswer = { status: 200 | 400 | 401 | 404 | 413 | 500; outcomes: string[] };
// The secret that signs Meta webhooks: the configured app secret (WHATSAPP_*, HYG-AUDIT-31 preparation) when set, else the mock secret
// (null in production or without a KEK ring: the webhook answers 404).
export function metaAppSecret(): Buffer | null {
  return whatsappConfig()?.appSecret ?? mockMetaAppSecret();
}
// The GET subscribe handshake with the configured verify token (constant time); null when WHATSAPP_* is unset (the route keeps its mock rule).
export function metaVerifyChallenge(q: URLSearchParams): string | null | false {
  const cfg = whatsappConfig();
  if (!cfg) return null;
  // Both sides hashed first: equal-length digests, so the comparison time does not depend on the token's length or content.
  const digest = (v: string) => createHash("sha256").update(v, "utf8").digest();
  const same = timingSafeEqual(digest(q.get("hub.verify_token") ?? ""), digest(cfg.verifyToken));
  const challenge = q.get("hub.challenge") ?? "";
  return q.get("hub.mode") === "subscribe" && same && /^[0-9A-Za-z_-]{1,128}$/.test(challenge) ? challenge : false;
}

// The whole handling of one Meta webhook POST on an unbound pool. 404 without the mock secret (no keys, or production); 413 above 64 KB;
// 401 bad signature (a non-personal receipt per event when parseable); 400 not a WABA webhook; 200 otherwise (processed, duplicate, held,
// dropped — Meta stops retrying); 500 when an event could not be stored with its effects (T-095: a reminder reply that cannot be applied) —
// that event rolled back whole, so Meta's redelivery processes it again; the events before it are stored and answer "duplicate" then. An event
// that can never be stored (malformed, or refused by the database as invalid) is kept as a refused receipt (ids only) and the rest go on.
export async function receiveMetaWebhook(pool: pg.Pool, rawBody: string, signature: string | null): Promise<WebhookAnswer> {
  const secret = metaAppSecret();
  if (!secret) return { status: 404, outcomes: ["unavailable"] };
  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) return { status: 413, outcomes: ["too_large"] };
  const sha = createHash("sha256").update(rawBody, "utf8").digest("hex");
  const ok = verifyMeta(secret, rawBody, signature);
  let events: Parsed[];
  try {
    events = parseMetaWebhook(rawBody, secret);
  } catch {
    if (!ok) await drop(pool, { state: "rejected_signature", provider_event_id: `sha:${sha.slice(0, 32)}`, kind: "unknown", body_sha256: sha, error_code: "bad_signature" });
    return { status: ok ? 400 : 401, outcomes: [ok ? "bad_payload" : "rejected_signature"] };
  }
  if (!ok) {
    for (const ev of events) await drop(pool, { state: "rejected_signature", provider_event_id: ev.providerEventId, kind: ev.kind === "refused" ? ev.of : ev.kind,
      phone_number_id: ev.phoneNumberId, body_sha256: sha, error_code: "bad_signature" });
    return { status: 401, outcomes: events.map(() => "rejected_signature") };
  }
  const outcomes: string[] = [];
  for (const ev of events) {
    try {
      outcomes.push(ev.kind === "refused" ? await refuse(pool, ev.of, ev, sha)
        : await ingestOne(pool, ev, sha).catch((e) => { // its connection is back in the pool here
          if (e instanceof NeverStored) return refuse(pool, ev.kind, ev, sha);
          throw e;
        }));
    } catch (e) {
      // the error name only (no message: it may carry provider or patient data)
      console.error("meta_webhook_event_failed", e instanceof Error ? e.name : "unknown");
      return { status: 500, outcomes: [...outcomes, "retry"] };
    }
  }
  return { status: 200, outcomes };
}
async function refuse(pool: pg.Pool, kind: EventKind, ev: Parsed, sha: string): Promise<string> {
  await drop(pool, { state: "refused_event", provider_event_id: ev.providerEventId, kind, phone_number_id: ev.phoneNumberId, body_sha256: sha, error_code: "event_refused" });
  return "refused";
}
// The event itself is invalid (class 22 and check / not-null violations of meta_webhook_ingest): no redelivery can store it.
const neverStorable = (e: unknown) => /^(22|23502|23514)/.test(String((e as { code?: unknown } | null)?.code ?? ""));
class NeverStored extends Error {}
async function drop(pool: pg.Pool, p: Record<string, string>) {
  const c = await pool.connect();
  try {
    await c.query(`select meta_webhook_drop($1::jsonb)`, [JSON.stringify(p)]);
  } finally {
    c.release();
  }
}
async function ingestOne(pool: pg.Pool, ev: Exclude<Parsed, { kind: "refused" }>, sha: string): Promise<string> {
  const c = await pool.connect();
  try {
    if (ev.kind === "preference") { // one statement; no payload is kept, so no key is needed
      const p = { provider_event_id: ev.providerEventId, phone_number_id: ev.phoneNumberId, body_sha256: sha, contact_wa_id: ev.contactWaId, value: ev.value, at: ev.at.toISOString() };
      return await c.query(`select promo_preference_handle($1::jsonb) r`, [JSON.stringify(p)]).then((q) => q.rows[0].r as string,
        (e) => { throw neverStorable(e) ? new NeverStored() : e; });
    }
    await c.query("begin");
    const route = (await c.query(`select tenant_id from waba_route_resolve($1)`, [ev.phoneNumberId])).rows[0] as { tenant_id: string } | undefined;
    const p: Record<string, Json> = { provider_event_id: ev.providerEventId, kind: ev.kind, phone_number_id: ev.phoneNumberId, body_sha256: sha };
    if (route) {
      const keys = await webhookKeys(c, route.tenant_id);
      const r = ring();
      const sealedRaw = encryptField(r, keys, P_RAW, ev.raw);
      p.raw_payload_enc = sealedRaw;
      p.payload_dek_ref = dekRef(sealedRaw);
      if (ev.kind === "message") {
        Object.assign(p, { contact_wa_id: ev.contactWaId, direction: ev.direction, sent_via: ev.sentVia, msg_kind: ev.msgKind,
          provider_message_id: ev.providerEventId, provider_at: ev.at.toISOString() });
        if (ev.contactName) {
          const s = encryptField(r, keys, P_CONTACT, ev.contactName);
          Object.assign(p, { contact_name_enc: s, contact_name_dek_ref: dekRef(s) });
        }
        if (ev.body) {
          const s = encryptField(r, keys, P_BODY, ev.body);
          Object.assign(p, { body_enc: s, body_dek_ref: dekRef(s) });
        }
        if (ev.mediaMetaId) Object.assign(p, { media_meta_id: ev.mediaMetaId, media_mime_type: ev.mediaMimeType });
      } else {
        Object.assign(p, { target_message_id: ev.target, observed_status: ev.status, status_at: ev.at.toISOString() });
      }
    }
    let out: string;
    try {
      out = (await c.query(`select meta_webhook_ingest($1::jsonb) r`, [JSON.stringify(p)])).rows[0].r as string;
    } catch (e) {
      throw neverStorable(e) ? new NeverStored() : e;
    }
    // T-095: a reminder reply moves the appointment in the same transaction as the message (ids and the action code only). Atomic on
    // purpose (supervisor 2026-11-16): if the reply cannot be applied, the message and its receipt roll back too and the webhook does not
    // answer 2xx, so the provider's redelivery of the same message is processed again from the start — never a stored message whose
    // Konfirmasi / Ubah Jadwal was silently lost, never applied twice (the redelivery after a success is a duplicate).
    if (out === "processed" && ev.kind === "message" && ev.direction === "in" && ev.replyAction) {
      await c.query(`select reminder_reply_handle($1::jsonb)`, [JSON.stringify({ phone_number_id: ev.phoneNumberId,
        provider_message_id: ev.providerEventId, action: ev.replyAction, context_provider_message_id: ev.contextMessageId ?? null })]);
    }
    // P27: the same rule for a stop word, so a refusal of promos is never stored without its effect
    if (out === "processed" && ev.kind === "message" && ev.direction === "in" && ev.stop) {
      await c.query(`select promo_stop_handle($1::jsonb)`, [JSON.stringify({ phone_number_id: ev.phoneNumberId, provider_message_id: ev.providerEventId })]);
    }
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

// ── Staff commands ─────────────────────────────────────────────────────────────────────────────────────────────────

export type SendRequest = { kind: "text"; body: string } | { kind: "template"; templateId: string; params: string[] };
// The caller's transaction (withTenantContext bound to the request's context); a send opens one per step.
export type InTx = <T>(fn: (db: pg.ClientBase) => Promise<T>) => Promise<T>;
// `unknown`: the row is still queued, so the message may have been sent. `failed` with `failure`: it surely did not go out (absent on a replay).
export type SendResult = { messageId: string; status: string; replayed: boolean; failure?: Exclude<SendFailure, "unknown"> };
type Queued = { messageId: string; input: SendInput };
// Send in three steps (r1 P2-1; HYG-AUDIT-118): the definer decides (window, approved template, consent, capability) and the queued row commits with
// its idempotency key; the port sends outside any transaction (no lock and no connection is held meanwhile); a second transaction records sent or
// failed. A process, database or answer lost after the first commit leaves the row queued: `unknown`. The same key only ever answers the stored
// state, so nothing is sent twice; a message that failed is sent again under a new key.
export async function sendInboxMessage(tx: InTx, key: string, conversationId: string, req: SendRequest, o: { port?: InboxPort } = {}): Promise<SendResult> {
  const port = portOr(o.port);
  const q = await tx((db) => queueInboxMessage(db, key, conversationId, req, !!o.port));
  if ("status" in q) return q;
  const unknown: SendResult = { messageId: q.messageId, status: "unknown", replayed: false };
  let providerMessageId: string | null = null;
  let failure: SendResult["failure"];
  try {
    providerMessageId = (await port.sendMessage(q.input)).providerMessageId;
  } catch (e) {
    const outcome = sendFailureOf(e);
    // ids and codes only (W-10): the HTTP status or the error's name
    const status = (e as { status?: unknown } | null)?.status;
    console.error("inbox: send failed", { message: q.messageId, outcome, code: typeof status === "number" ? `http_${status}` : e instanceof Error ? e.name : "send_failed" });
    if (outcome === "unknown") return unknown;
    failure = outcome;
  }
  try {
    const status = await tx(async (db) => (await db.query(failure ? `select inbox_send_fail($1) r` : `select inbox_send_record($1, $2) r`,
      failure ? [q.messageId] : [q.messageId, providerMessageId])).rows[0].r as string);
    return { messageId: q.messageId, status, replayed: false, ...(failure && { failure }) };
  } catch (e) {
    console.error("inbox: outcome not recorded", { message: q.messageId, code: (e as { code?: unknown } | null)?.code ?? "unknown" });
    return unknown;
  }
}
// The first transaction: the stored answer of a replay, or the queued row and what the port needs. Whatever cannot be sent (no token, no key) throws
// here, so nothing is stored.
async function queueInboxMessage(db: pg.ClientBase, key: string, conversationId: string, req: SendRequest, ownPort: boolean): Promise<SendResult | Queued> {
  await assertProductionGoLive(db);
  if (!ownPort && deployEnv() === "production") throw new InboxError("ERR_NOT_AVAILABLE", "live_graph_not_configured"); // the default port is the mock
  await bindDeployEnv(db);
  const p: Record<string, Json> = { kind: req.kind };
  if (req.kind === "text") {
    const text = req.body.trim();
    if (!text || text.length > 4096) throw new InboxError("ERR_INVALID_INPUT", "body");
    const keys = await staffKeys(db, true);
    const s = encryptField(ring(), keys!, P_BODY, text);
    Object.assign(p, { body_enc: s, body_dek_ref: dekRef(s) });
  } else {
    p.template_id = req.templateId;
  }
  // the fingerprint covers the intent, never the ciphertext (a fresh IV per attempt)
  const body: Record<string, Json> = { conversation_id: conversationId, kind: req.kind,
    digest: createHash("sha256").update(req.kind === "text" ? req.body.trim() : `${req.templateId}|${req.params.join("|")}`).digest("hex") };
  const out = await call(() => runCommand<Json>(db, { command: "inbox_send", key, body },
    async (c) => ((await c.query(`select inbox_send_queue($1, $2, $3::jsonb) r`, [key, conversationId, JSON.stringify(p)])).rows[0]?.r ?? null) as Json));
  if (!out.ok) throw out.error;
  const q = out.result as Record<string, Json>;
  // a replay (the idempotency record or the definer's own key) never calls the port again
  if (out.replayed || q.replayed === true || q.status !== "queued") {
    const cur = (await db.query(`select status from messages where id = $1`, [q.message_id])).rows[0];
    const status = String(cur?.status ?? q.status);
    return { messageId: String(q.message_id), status: status === "queued" ? "unknown" : status, replayed: true };
  }
  const route = (await db.query(`select w.meta_waba_id, n.phone_number_id, c.contact_wa_id, c.waba_id
       from conversations c join waba_accounts w on w.tenant_id = c.tenant_id and w.id = c.waba_id
       join wa_numbers n on n.tenant_id = c.tenant_id and n.id = c.wa_number_id where c.id = $1`, [conversationId])).rows[0];
  if (!route.contact_wa_id) throw new InboxError("ERR_VERSION_CONFLICT", "contact_cleared");
  const sealed = (await call(() => db.query(`select encrypted_token from inbox_sealed_token($1)`, [route.waba_id]))).rows[0];
  if (!sealed) throw new InboxError("ERR_VERSION_CONFLICT", "no_active_token");
  const keys = await staffKeys(db, false);
  const to = { metaWabaId: route.meta_waba_id, phoneNumberId: route.phone_number_id, to: route.contact_wa_id,
    accessToken: decryptField(ring(), keys!, "waba.token", sealed.encrypted_token) };
  return { messageId: String(q.message_id), input: req.kind === "text" ? { kind: "text", ...to, body: req.body.trim() }
    : { kind: "template", ...to, templateName: String(q.template_name), language: String(q.template_language), params: req.params } };
}

// why a chat is matched to a patient whose recorded numbers do not include it (P27); kept in the activity log
export type MatchReason = "nomor_baru" | "nomor_kedua" | "nomor_keluarga";
export type ConversationAction =
  | { action: "assign"; staffId: string } | { action: "unassign" } | { action: "route"; branchId: string } | { action: "match"; patientId: string; reason?: MatchReason }
  | { action: "close" } | { action: "reopen" } | { action: "labels"; labels: string[] };
export async function updateConversation(db: pg.ClientBase, conversationId: string, a: ConversationAction) {
  await assertProductionGoLive(db);
  const p: Record<string, Json> = { action: a.action };
  if (a.action === "assign") p.staff_id = a.staffId;
  if (a.action === "route") p.branch_id = a.branchId;
  if (a.action === "match") {
    p.patient_id = a.patientId;
    if (a.reason) p.reason = a.reason;
  }
  if (a.action === "labels") p.labels = a.labels;
  return call(async () => (await db.query(`select inbox_conversation_update($1, $2::jsonb) r`, [conversationId, JSON.stringify(p)])).rows[0].r);
}

export async function saveTemplate(db: pg.ClientBase, key: string, t: { name: string; language?: string; category: string; body: string; paramCount?: number }) {
  await assertProductionGoLive(db);
  const p = { name: t.name, language: t.language ?? "id", category: t.category, body: t.body, param_count: t.paramCount ?? 0 };
  return call(async () => (await db.query(`select wa_template_save($1, $2::jsonb) r`, [key, JSON.stringify(p)])).rows[0].r as string);
}
// Sync the approved/pending/rejected templates from the mock port.
export async function syncTemplates(db: pg.ClientBase, o: { port?: InboxPort } = {}) {
  await assertProductionGoLive(db);
  await bindDeployEnv(db);
  if (deployEnv() === "production") throw new InboxError("ERR_NOT_AVAILABLE", "live_graph_not_configured");
  const w = (await db.query(`select id, meta_waba_id from waba_accounts where state <> 'revoked' limit 1`)).rows[0];
  const sealed = w ? (await call(() => db.query(`select encrypted_token from inbox_sealed_token($1)`, [w.id]))).rows[0] : undefined;
  if (!w || !sealed) throw new InboxError("ERR_VERSION_CONFLICT", "no_waba");
  const keys = await staffKeys(db, false);
  const list = await portOr(o.port).fetchTemplates({ metaWabaId: w.meta_waba_id, accessToken: decryptField(ring(), keys!, "waba.token", sealed.encrypted_token) });
  const p = { templates: list.map((t) => ({ name: t.name, language: t.language, category: t.category, status: t.status, body: t.body, param_count: t.paramCount })) };
  return call(async () => (await db.query(`select wa_template_sync($1::jsonb) r`, [JSON.stringify(p)])).rows[0].r as number);
}

// ── Readers (bodies opened on the server for the inbox roles only) ────────────────────────────────────────────────

// contact_wa_id: null in a chat whose data was cleared on request (0228).
export type InboxRow = { id: string; branch_id: string | null; branch_name: string | null; contact_wa_id: string | null; contact_name: string | null;
  patient_id: string | null; patient_name: string | null; assignee_staff_id: string | null; assignee_name: string | null; state: string; labels: string[];
  window_open: boolean; window_expires_at: string | null; awaiting_reply: boolean; waiting_since: string | null; first_response_at: string | null; last_activity_at: string };
export type InboxList = { role: string; can_write: boolean; now: string; sla_minutes: number; unanswered: number; conversations: InboxRow[] };
const open = (keys: TenantKeys | null, purpose: string, v: string | null) => {
  if (!v || !keys) return null;
  try {
    return decryptField(ring(), keys, purpose, v);
  } catch {
    return null;
  }
};
export async function inboxList(db: pg.ClientBase, filter = "all", branchId: string | null = null): Promise<InboxList> {
  type Raw = Omit<InboxList, "conversations"> & { conversations: (Omit<InboxRow, "contact_name"> & { contact_name_enc: string | null })[] };
  const r = await call(async () => (await db.query(`select inbox_list($1, $2) r`, [filter, branchId])).rows[0].r as Raw);
  const keys = r.conversations.length ? await staffKeys(db, false) : null;
  return { ...r, conversations: r.conversations.map(({ contact_name_enc, ...c }) => ({ ...c, contact_name: open(keys, P_CONTACT, contact_name_enc) })) };
}
export type ThreadMessage = { id: string; direction: "in" | "out"; sent_via: string; kind: string; body: string | null; template_name: string | null;
  media_mime_type: string | null; status: string; at: string; author_name: string | null };
// promo (P27): locked = the clinic's legal gate is closed; refused = never to this chat, without saying why
export type PromoState = "locked" | "refused" | "open";
export type Thread = { role: string; can_write: boolean; now: string; promo: PromoState;
  conversation: { id: string; branch_id: string | null; contact_wa_id: string | null; contact_name: string | null; patient_id: string | null; assignee_staff_id: string | null;
    state: string; labels: string[]; window_expires_at: string | null; window_open: boolean; sending: boolean; stop_requested_at: string | null };
  messages: ThreadMessage[];
  patient: null | { id: string; full_name: string; mrn: string; marketing_consent: boolean; next_appointment_at: string | null };
  templates: { id: string; name: string; language: string; category: string; param_count: number; body: string }[] };
export async function inboxThread(db: pg.ClientBase, conversationId: string): Promise<Thread> {
  const r = await call(async () => (await db.query(`select inbox_thread_get($1) r`, [conversationId])).rows[0].r);
  const keys = await staffKeys(db, false);
  const { contact_name_enc, ...conv } = r.conversation;
  return { ...r, conversation: { ...conv, contact_name: open(keys, P_CONTACT, contact_name_enc) },
    messages: r.messages.map(({ body_enc, ...m }: { body_enc: string | null } & ThreadMessage) => ({ ...m, body: open(keys, P_BODY, body_enc) })) };
}
export type TemplateList = { role: string; can_manage: boolean;
  templates: { id: string; name: string; language: string; category: string; status: string; body: string; param_count: number; updated_at: string }[] };
export const templateList = (db: pg.ClientBase) => call(async () => (await db.query(`select wa_templates_list() r`)).rows[0].r as TemplateList);
