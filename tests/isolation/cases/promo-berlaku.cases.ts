// Promo Berlaku (q-market-2, 0327): the codes the cashier may offer today. B runs a code with a secret name. As A's Central CS nothing of B shows.
import { withTenantContext } from "../../../src/db/rls/context";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { promoOffers } from "../../../src/modules/promo/offers";
import { createPromoCode } from "../../../src/modules/promo/promo";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

async function person(env: IsolationEnv, tenantId: string, role: "central_cs" | "marketing") {
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`${role}.${crypto.randomUUID()}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Staf Iso" });
  const c = await env.owner.connect();
  try {
    await assignRole(c, { tenantId, staffId, role });
  } finally {
    c.release();
  }
  return resolveContext(env.app, acc, { tenantId, actingRole: role });
}
const codes = new Map<string, string>(); // the victim's last code: each run makes a new one
const codeOf = (env: IsolationEnv) => codes.get(env.victim.tenantId) ?? "";
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

export default defineCases({
  kind: "route",
  id: "/katalog/promo",
  expect: "filtered",
  marker: codeOf,
  async run(env) {
    const mk = await person(env, env.victim.tenantId, "marketing");
    codes.set(env.victim.tenantId, `RHS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`);
    env.victimSecret(codeOf(env));
    const by = (await env.owner.query(`select id from staff where tenant_id = $1 order by created_at limit 1`, [env.victim.tenantId])).rows[0].id as string;
    const item = (await env.owner.query(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', $2, $3) returning id`, [env.victim.tenantId, `PB${crypto.randomUUID().slice(0, 6).toUpperCase()}`, by])).rows[0].id as string;
    await env.owner.query(
      `insert into catalog_versions (tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, category, treatment_min, online_bookable, contraindications, reason, created_by, created_as)
       values ($1, $2, 1, 'active', 'Facial Iso', 'exempt_medical', 'Jasa medis', 500000, 'facial', 30, false, 'Tidak ada', 'Uji', $3, 'owner')`, [env.victim.tenantId, item, by]);
    await withTenantContext(env.app, mk, async (db) => {
      await createPromoCode(db, crypto.randomUUID(), codeOf(env), 5, { validFrom: day(-1), validTo: day(5), discountKind: "percent", discountValue: 10, itemIds: [item] });
    });
    const cs = await person(env, env.actor.tenantId, "central_cs");
    const x = await withTenantContext(env.app, cs, (db) => promoOffers(db, env.actor.branchId));
    return { status: 200, body: JSON.parse(JSON.stringify(x)) };
  },
});
