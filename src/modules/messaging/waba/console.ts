// The KlinikMu team connects a clinic's WhatsApp from the console (VW-3, drizzle/0466_console_waba.sql). The app calls the Graph port between the two definers:
// vendor_console_waba_open (admits the person, hands over wrapped keys and the sealed token) and vendor_console_waba_save (writes the answer). The token and
// the PIN are opened and sealed here only; nothing of them is returned or logged. Outside production on the mock port; in production the definers refuse
// until a live port exists.
import { randomInt } from "node:crypto";
import type pg from "pg";
import { decryptField, encryptField, newWrappedDek } from "../../../lib/keys/envelope";
import { keysOf, requireKekRing } from "../../../lib/keys/runtime";
import { logFailure } from "../../../lib/log";
import { deployEnv } from "../../vendor/profile/profile";
import { call, type ConsoleCall, type Result } from "../../vendor/tenants/tenants";
import { mockWabaGraphPort } from "./mock";
import type { WabaGraphPort } from "./port";

const TOKEN = "waba.token";
const PIN = "waba.pin";
let mock: WabaGraphPort | null = null;
export const wabaConnectable = () => deployEnv() !== "production";

export type ConsoleWaba = {
  waba: { id: string; state: string; verification: string; since: string; revoked_at: string | null; end_note: string | null; limit: number | null; restriction: "start" | "all" | null } | null;
  numbers: { id: string; phone_number: string; display_name: string; branch: string | null; state: string; quality: string; name_status: string }[];
  free_branches: { id: string; name: string }[]; brand_free: boolean;
};
export const consoleWaba = (db: pg.Pool, c: ConsoleCall, tenant: string) =>
  call<ConsoleWaba>(db, `select vendor_console_waba_view($1, $2, $3) as r`, [c.token, c.ip, tenant], { tenant });

type Opened = { replayed: boolean; keys: { version: number; wrapped: string; is_current: boolean }[]; meta_waba_id: string | null; encrypted_token: string | null;
  numbers: { id: string; phone_number: string; phone_number_id: string; display_name: string; is_coexistence: boolean; pin: string | null }[] };
type Step = "connect" | "number" | "check" | "end";
// the definers read the deployment from the session; set in the same statement, before the function runs
const ENV = (n: number) => `from (select set_config('app.deploy_env', $${n}, true) offset 0) e`;
const open = (db: pg.Pool, c: ConsoleCall, tenant: string | null, step: Step, key: string | null, wrapped: string | null = null) =>
  call<Opened>(db, `select vendor_console_waba_open($1, $2, $3, $4, $5, $6) as r ${ENV(7)}`, [c.token, c.ip, tenant, step, key, wrapped, deployEnv()], { tenant });
const save = <T = object>(db: pg.Pool, c: ConsoleCall, tenant: string | null, step: Step, key: string | null, p: object) =>
  call<T & { replayed: boolean }>(db, `select vendor_console_waba_save($1, $2, $3, $4, $5, $6::jsonb) as r ${ENV(7)}`, [c.token, c.ip, tenant, step, key, JSON.stringify(p), deployEnv()], { tenant });
const refused = (reason: string): Result<never> => ({ ok: false, code: "ERR_NOT_AVAILABLE", reason });
// An answer of the port, or the plain refusal: the error is named in the log, never what was sent.
async function asked<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    logFailure("waba console port", e);
    return null;
  }
}
const portOr = (p?: WabaGraphPort) => p ?? (mock ??= mockWabaGraphPort());
const dekRef = (sealed: string) => `dek:v${sealed.split(".")[1]}`;

export async function consoleWabaConnect(db: pg.Pool, c: ConsoleCall, tenant: string | null, key: string, code: string, port?: WabaGraphPort): Promise<Result<object>> {
  const ring = requireKekRing();
  const o = await open(db, c, tenant, "connect", key, tenant && newWrappedDek(ring, tenant, 1).wrapped);
  if (!o.ok) return o;
  if (o.data.replayed) return { ok: true, data: {} };
  const p = portOr(port);
  const got = await asked(async () => {
    const ex = await p.exchangeCode({ code, onboardingChannel: "cloud_api" });
    return { ex, sub: await p.subscribeApp({ metaWabaId: ex.metaWabaId, accessToken: ex.accessToken }) };
  });
  if (!got) return refused("waba_code_refused");
  const sealed = encryptField(ring, keysOf(tenant!, o.data.keys)!, TOKEN, got.ex.accessToken);
  return save(db, c, tenant, "connect", key, { encrypted_token: sealed, dek_ref: dekRef(sealed), token_kind: got.ex.tokenKind, granted_scopes: got.ex.grantedScopes, meta_waba_id: got.ex.metaWabaId,
    meta_business_id: got.ex.metaBusinessId, business_verification_status: got.ex.businessVerificationStatus, portfolio_messaging_limit: got.ex.portfolioMessagingLimit, app_subscribed: got.sub.subscribed });
}

// The number's row first, then Meta (`consoleWabaCheck` registers every number that still waits), so a lost answer is finished by "Periksa Lagi".
export async function consoleWabaNumber(db: pg.Pool, c: ConsoleCall, tenant: string | null, key: string,
  n: { phoneNumber: string; phoneNumberId: string; branchId: string | null; isCoexistence: boolean }, port?: WabaGraphPort): Promise<Result<object>> {
  const ring = requireKekRing();
  const o = await open(db, c, tenant, "number", key);
  if (!o.ok) return o;
  // also for a repeated press: the save compares what was sent under the key (0627) and keeps the first PIN
  const pin = encryptField(ring, keysOf(tenant!, o.data.keys)!, PIN, String(randomInt(0, 1_000_000)).padStart(6, "0"));
  const s = await save<{ pending: boolean }>(db, c, tenant, "number", key,
    { phone_number: n.phoneNumber, phone_number_id: n.phoneNumberId, branch_id: n.branchId, is_coexistence: n.isCoexistence, registration_pin_enc: pin, pin_dek_ref: dekRef(pin) });
  if (!s.ok || !s.data.pending) return s;
  const done = await consoleWabaCheck(db, c, tenant, port);
  return !done.ok && done.reason === "waba_provider" ? refused("waba_number_waits") : done;
}

export async function consoleWabaCheck(db: pg.Pool, c: ConsoleCall, tenant: string | null, port?: WabaGraphPort): Promise<Result<object>> {
  const ring = requireKekRing();
  const o = await open(db, c, tenant, "check", null);
  if (!o.ok) return o;
  const { meta_waba_id: metaWabaId, encrypted_token, numbers } = o.data;
  const keys = keysOf(tenant!, o.data.keys);
  if (!metaWabaId || !encrypted_token || !keys) return refused("waba_none");
  const p = portOr(port);
  const answer = await asked(async () => {
    const accessToken = decryptField(ring, keys, TOKEN, encrypted_token);
    const facts: Record<string, { display_name_status: string; quality_rating: string }> = {};
    for (const x of numbers.filter((y) => y.pin)) {
      const r = await p.registerNumber({ metaWabaId, phoneNumberId: x.phone_number_id, phoneNumber: x.phone_number, displayName: x.display_name, pin: decryptField(ring, keys, PIN, x.pin!),
        isCoexistence: x.is_coexistence, historySyncEnabled: false, accessToken });
      if (r.registered) facts[x.phone_number_id] = { display_name_status: r.displayNameStatus, quality_rating: r.qualityRating };
    }
    const known = numbers.filter((y) => !y.pin).map((y) => y.phone_number_id);
    const s = await p.fetchWabaStatus({ metaWabaId, phoneNumberIds: known, accessToken });
    for (const id of known) if (s.numbers[id]) facts[id] = { display_name_status: s.numbers[id].displayNameStatus, quality_rating: s.numbers[id].qualityRating };
    return { business_verification_status: s.businessVerificationStatus, portfolio_messaging_limit: s.portfolioMessagingLimit, numbers: facts };
  });
  return answer ? save(db, c, tenant, "check", null, answer) : refused("waba_provider");
}

export const consoleWabaEnd = (db: pg.Pool, c: ConsoleCall, tenant: string | null, reason: string) => save(db, c, tenant, "end", null, { reason });
