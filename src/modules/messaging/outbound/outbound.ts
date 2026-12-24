// Outbound WhatsApp (PR-31, PR-4, PR-15; T-094, migration 0109, DEC-106). Staff enqueue care reminders, aftercare notes, promos (consent and
// role checked by the definers) and the WhatsApp bill; the queue carries ids only. The dispatch runs on an unbound worker, one clinic and one
// small batch at a time (HYG-AUDIT-118, 0193): outbound_claim_tenant applies consent (PR-4), the legal gate and the hours for every promo (P27, 0243), the suspended-tenant hold (PR-56), the appointment's
// state and the 07:00-21:00 window (PR-69) and the budget (W-06, PR-31) and returns the rows to send with params built from the ids (no
// clinical content); this module opens the sealed token, calls the Meta port (the mock adapter — DEC-082: no live call) and records each
// result: outbound_complete_attempt (sent, or a final refusal), outbound_release (it surely never left: tried again later, five attempts in all), or
// nothing when the answer is unknown — that row stays claimed, is shown as unknown after 15 minutes and is never sent again by itself. Without
// the process's key ring nothing could be sent, so the dispatch stops before it claims.
import type pg from "pg";
import { CommandError, runCommand, type ErrorCode, type Json } from "../../../lib/command";
import { oneClinics, TenantJobError } from "../../../lib/each-tenant";
import { decryptField, type KekRing, type TenantKeys, type WrappedDek } from "../../../lib/keys/envelope";
import { EncryptionUnavailableError, kekRing } from "../../../lib/keys/runtime";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { mockInboxPort } from "../inbox/mock";
import { sendFailureOf, type InboxPort } from "../inbox/port";
import type { OUTBOUND_PURPOSES, OUTBOUND_SOURCES } from "../schema";

export type OutboundPurpose = (typeof OUTBOUND_PURPOSES)[number];
export type OutboundSource = (typeof OUTBOUND_SOURCES)[number];

export class OutboundError extends CommandError {
  constructor(code: ErrorCode, readonly reason?: string) {
    super(code);
  }
}
const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT", "ERR_GATE_CLOSED"]);
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CommandError) throw e;
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new OutboundError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}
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

export type Enqueue = { purpose: Exclude<OutboundPurpose, "bill">; patientId: string; templateId: string; sourceKind: OutboundSource; sourceId: string;
  branchId?: string; plannedFor?: string };
export async function enqueueOutbound(db: pg.ClientBase, key: string, e: Enqueue) {
  await assertProductionGoLive(db);
  const p: Record<string, Json> = { purpose: e.purpose, patient_id: e.patientId, template_id: e.templateId, source_kind: e.sourceKind, source_id: e.sourceId };
  if (e.branchId) p.branch_id = e.branchId;
  if (e.plannedFor) p.planned_for = e.plannedFor;
  const out = await call(() => runCommand<string>(db, { command: "outbound_enqueue", key, body: p },
    async (c) => (await c.query(`select outbound_enqueue($1, $2::jsonb) r`, [key, JSON.stringify(p)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { outboundId: out.result, replayed: out.replayed };
}

// Kirim Tagihan WhatsApp (PR-15): the visit's unpaid bill as the approved utility template `tagihan_kunjungan`.
export async function sendWhatsappBill(db: pg.ClientBase, key: string, visitId: string) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<string>(db, { command: "outbound_bill", key, body: { visit_id: visitId } },
    async (c) => (await c.query(`select outbound_bill($1, $2) r`, [key, visitId])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { outboundId: out.result, replayed: out.replayed };
}

/** Whether promos may be sent at all (the legal gate Q-15); never which evidence is missing. */
export const promoGateOpen = (db: pg.ClientBase) => call(async () => (await db.query(`select promo_gate_open() r`)).rows[0].r as boolean);

export type Backlog = { role: string; queued: { planned_for: string; purpose: OutboundPurpose; count: number; deferred_budget: number; deferred_suspended: number }[];
  // sends without an answer for 15 minutes, claimed in the last 24 hours (they may have been sent; never sent again by themselves)
  unknown: { planned_for: string; purpose: OutboundPurpose; count: number }[] };
export const outboundBacklog = (db: pg.ClientBase, branchId?: string) =>
  call(async () => (await db.query(`select outbound_backlog($1) r`, [branchId ?? null])).rows[0].r as Backlog);

type Claimed = { id: string; attempt: number; tenant_id: string; meta_waba_id: string; phone_number_id: string; to: string; template_name: string; template_language: string;
  params: string[] | null; encrypted_token: string | null; keys: { version: number; wrapped: string; is_current: boolean }[] };
const BATCH = 20;
// The dispatch on an unbound worker connection (no tenant context): per clinic, claim a batch, send it through the port, record each result, until
// the clinic has nothing due. One clinic's failure, a result the database refused to record included, is logged (ids and codes only), the others
// go on, and at the end a TenantJobError tells the runner, so it reaches the worker heartbeat. `failed` counts final failures and
// results that could not be recorded; a released or unknown message is neither sent nor failed.
export async function runOutboundDispatch(worker: pg.Pool | pg.ClientBase, o: { now?: Date; port?: InboxPort } = {}) {
  const port = o.port ?? mockInboxPort();
  const now = o.now ?? null;
  const result = { sent: 0, failed: 0 };
  const due = (await worker.query<{ r: { tenant_id: string }[] }>(`select outbound_claim_tenants($1) r`, [now])).rows[0].r;
  if (!due.length) return result;
  const kek = ring();
  const broken: { tenantId: string; code: string }[] = [];
  for (const tenantId of new Set(due.map((x) => x.tenant_id))) {
    try {
      for (;;) {
        const claimed = (await worker.query<{ r: Claimed[] }>(`select outbound_claim_tenant($1, $2, $3) r`, [tenantId, now, BATCH])).rows[0].r;
        for (const c of claimed) {
          const code = await sendOne(worker, port, kek, c, now, result);
          if (code && broken.at(-1)?.tenantId !== tenantId) broken.push({ tenantId, code });
        }
        if (claimed.length < BATCH) break;
      }
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      if (!oneClinics(code)) throw e; // the connection or the server is gone: the other clinics cannot be served either
      console.error("outbound: dispatch failed for one clinic", { tenant: tenantId, code });
      if (broken.at(-1)?.tenantId !== tenantId) broken.push({ tenantId, code });
    }
  }
  if (broken.length) throw new TenantJobError("outbound.dispatch", broken);
  return result;
}
// The clinic's token, or null when it is absent or these keys cannot open it (a key version that is not loaded, a wrong key).
function tokenOf(kek: KekRing, c: Claimed): string | null {
  const keys = keysOf(c.tenant_id, c.keys);
  if (!keys || !c.encrypted_token) return null;
  try {
    return decryptField(kek, keys, "waba.token", c.encrypted_token);
  } catch {
    return null;
  }
}
// Returns the SQLSTATE when the database refused to record the result (the message may be sent and stays claimed), else null.
async function sendOne(worker: pg.Pool | pg.ClientBase, port: InboxPort, kek: KekRing, c: Claimed, now: Date | null, result: { sent: number; failed: number }): Promise<string | null> {
  let providerId: string | null = null;
  let error: string | null = null;
  let retry = false;
  try {
    const accessToken = tokenOf(kek, c);
    if (accessToken === null) {
      error = "token_unavailable"; // nothing was sent: the token or its key may be back at a later attempt
      retry = true;
    } else {
      providerId = (await port.sendMessage({ kind: "template", metaWabaId: c.meta_waba_id, phoneNumberId: c.phone_number_id, to: c.to,
        templateName: c.template_name, language: c.template_language, params: c.params ?? [], accessToken })).providerMessageId;
    }
  } catch (e) {
    const status = (e as { status?: unknown } | null)?.status;
    // the error's name or the HTTP status only — never a provider body
    error = typeof status === "number" ? `http_${status}` : e instanceof Error ? e.name : "send_failed";
    const outcome = sendFailureOf(e);
    if (outcome === "unknown") {
      console.error("outbound: send without an answer", { outbound: c.id, code: error });
      return null;
    }
    retry = outcome === "not_sent";
  }
  try {
    const st = retry
      ? (await worker.query<{ s: string }>(`select outbound_release($1, $2, $3, $4) s`, [c.id, c.attempt, error, now])).rows[0].s
      : (await worker.query<{ s: string }>(`select outbound_complete_attempt($1, $2, $3, $4, $5) s`, [c.id, c.attempt, providerId, error, now])).rows[0].s;
    if (st === "sent") result.sent++;
    else if (st !== "queued") result.failed++;
    return null;
  } catch (e) {
    // DEC-117 Row 7 P2: isolate completion failures per claimed row so remaining rows still dispatch.
    const code = (e as { code?: unknown } | null)?.code;
    console.error("outbound: result not recorded", { outbound: c.id, code: code ?? "unknown" });
    result.failed++;
    return typeof code === "string" ? code : "unknown"; // also when the server is gone: the runner hears of it at the end
  }
}
