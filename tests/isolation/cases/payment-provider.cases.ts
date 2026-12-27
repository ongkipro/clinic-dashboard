// DEL-2 cross-tenant negative case of Data Penyedia (0655): an owner's save lands in the owner's own clinic; the victim's data and keys stay and are not read.
import type pg from "pg";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { providerDetails, saveProviderDetails } from "../../../src/modules/payments/provider";
import type { ProviderInput } from "../../../src/modules/payments/provider-labels";
import { defineCases, type IsolationEnv, type Json } from "../case";
import { asSitusOwner } from "./situs.cases";

const name = (tenantId: string) => `Penyedia ${tenantId.replace(/-/g, "").slice(-10)}`;
const own = <T>(env: IsolationEnv, tenantId: string, fn: (db: pg.PoolClient) => Promise<T>) => asSitusOwner(env, tenantId, (db) => fn(db as pg.PoolClient));
const data = (tenantId: string): ProviderInput => ({ providerName: name(tenantId), merchantId: null, clientKey: null, mode: "sandbox", channels: [], fees: {}, bankName: null, accountNo: null, accountName: null,
  settleDays: null, paperState: "none", agreementNo: null, agreementOn: null, note: null });
const save = (env: IsolationEnv, t: string) => own(env, t, async (db) => saveProviderDetails(db, t, crypto.randomUUID(), (await providerDetails(db))?.version ?? 0, data(t), { secret_key: `synthetic-${t}` }));

export default defineCases({
  kind: "action", id: "app/(app)/kasir/pengaturan-bayar/actions", marker: (env) => name(env.victim.tenantId),
  async run(env) {
    setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
    await save(env, env.victim.tenantId);
    env.victimSecret(name(env.victim.tenantId));
    const stored = async () => JSON.stringify((await env.owner.query(`select * from payment_provider_details where tenant_id = $1`, [env.victim.tenantId])).rows);
    const before = await stored();
    await save(env, env.actor.tenantId);
    // the bound clinic decides: a save that names the victim cannot seal with the victim's data key and is refused
    const forVictim = await own(env, env.actor.tenantId, async (db) => saveProviderDetails(db, env.victim.tenantId, crypto.randomUUID(), (await providerDetails(db))!.version, data(env.actor.tenantId), { secret_key: "synthetic-other" }))
      .then(() => "done", () => "refused");
    if (env.actor.tenantId !== env.victim.tenantId && (await stored()) !== before || before.length < 10) throw new Error("the victim's provider data moved");
    return { attempts: { forVictim }, body: JSON.parse(JSON.stringify(await own(env, env.actor.tenantId, providerDetails))) as Json };
  },
});
