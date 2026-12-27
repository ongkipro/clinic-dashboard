// The clinic's payment provider, typed in by the owner (0655, DEC-376): what the provider and the agreement gave, kept ready for the adapter of that provider.
// Saving opens no payment and calls nobody. The keys are sealed here with the clinic's data key and the clear text goes nowhere else: not into the command's
// stored body (only a digest of it), not into a log, and it is never read back to a page.
import { createHash } from "node:crypto";
import type pg from "pg";
import { CommandError, runCommand, type Json } from "../../lib/command";
import { encryptField } from "../../lib/keys/envelope";
import { ensureTenantKeys, requireKekRing } from "../../lib/keys/runtime";
import { refusals } from "../refusals";
import type { Channel, KeyName, ProviderInput, ProviderView } from "./provider-labels";

export class ProviderRefused extends CommandError {}
const { call } = refusals(ProviderRefused, new Set(["ERR_FORBIDDEN", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));
/** The purpose each key is sealed under; the adapter opens it with the same words. */
export const KEY_PURPOSE: Record<KeyName, string> = { secret_key: "payment.secret_key", webhook_secret: "payment.webhook_secret", private_key: "payment.private_key" };

export async function providerDetails(db: pg.ClientBase): Promise<ProviderView | null> {
  const r = (await call(() => db.query(`select payment_provider_view() as v`))).rows[0].v;
  return r && {
    providerName: r.provider_name, merchantId: r.merchant_id, clientKey: r.client_key, mode: r.mode, channels: r.channels as Channel[], fees: r.fees, bankName: r.bank_name,
    accountNo: r.account_no, accountName: r.account_name, settleDays: r.settle_days, paperState: r.paper_state, agreementNo: r.agreement_no, agreementOn: r.agreement_on,
    note: r.note, keys: r.keys, version: r.version, updatedAt: r.updated_at, updatedBy: r.updated_by,
  };
}

/** `keys`: only what changes: the new key as typed, or null to remove the stored one. */
export async function saveProviderDetails(db: pg.ClientBase, tenantId: string, key: string, version: number, x: ProviderInput, keys: Partial<Record<KeyName, string | null>>) {
  const p: Record<string, Json> = {
    provider_name: x.providerName, merchant_id: x.merchantId, client_key: x.clientKey, mode: x.mode, channels: x.channels, fees: x.fees, bank_name: x.bankName,
    account_no: x.accountNo, account_name: x.accountName, settle_days: x.settleDays, paper_state: x.paperState, agreement_no: x.agreementNo, agreement_on: x.agreementOn, note: x.note,
  };
  const typed = Object.entries(keys) as [KeyName, string | null][];
  const digest = Object.fromEntries(typed.map(([k, v]) => [k, v === null ? null : createHash("sha256").update(`${tenantId}\n${k}\n${v}`).digest("hex")]));
  const out = await call(() => runCommand<{ version: number; dropped: boolean }>(db, { command: "payment_provider_save", key, body: { ...p, version, keys: digest } }, async (c) => {
    const sealed: Record<string, string | null> = {};
    if (typed.some(([, v]) => v !== null)) {
      const ring = requireKekRing(), dek = await ensureTenantKeys(c, ring, tenantId);
      for (const [k, v] of typed) sealed[k] = v === null ? null : encryptField(ring, dek, KEY_PURPOSE[k], v);
    } else for (const [k] of typed) sealed[k] = null;
    return (await call(() => c.query(`select payment_provider_save($1::jsonb, $2::jsonb, $3) as r`, [JSON.stringify(p), JSON.stringify(sealed), version]))).rows[0].r;
  }));
  if (!out.ok) throw out.error;
  return out.result;
}
