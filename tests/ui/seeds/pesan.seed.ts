// HYG-AUDIT-61: in-repo seed for tests/ui/pesan.spec.ts (pnpm ui:run; not part of pnpm test).
// T-090 browser check seed (synthetic; run by scripts/ui-run.sh): a clinic with two branches; owner, admin pusat, marketing,
// central CS, a Kemang FO, a Bintaro FO, an auditor; a connected WABA (mock Graph port) with a Kemang number and a brand-wide number, the
// recorded templates synced; four conversations from signed webhooks: Kemang open window, Kemang closed window (26 h ago), a brand-wide one
// to route, and one closed. Writes $UI_OUT/seed.json. The server shares the KEK (the webhook secret and the bodies derive from it).
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { inboundText } from "../../../src/modules/messaging/inbox/fixtures";
import { receiveMetaWebhook, syncTemplates, updateConversation } from "../../../src/modules/messaging/inbox/inbox";
import { mockMetaAppSecret, signMeta } from "../../../src/modules/messaging/inbox/mock";
import { mockWabaGraphPort } from "../../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../../src/modules/messaging/waba/waba";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-090 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  // the server's KEK ring (KEK_FILE: "1:<base64>\ncurrent=1")
  const kek = Buffer.from(readFileSync(process.env.KEK_FILE!, "utf8").split("\n")[0].split(":")[1], "base64");
  setKekRingForTests({ current: 1, keys: new Map([[1, kek]]) });
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 3 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool: pg.Pool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Pesan Sintetis', 'emkm')`, [t]);
  const br = async (c: string, n: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji 1') returning id`, [t, c, n])).rows[0].id as string;
  const b1 = await br("KMG", "Cabang Kemang");
  const b2 = await br("BTR", "Cabang Bintaro");
  const WIDE = ["owner", "auditor", "admin_pusat", "marketing", "central_cs"];
  const people: Record<string, { email: string; staffId: string; acc: string; role: string; branch?: string }> = {};
  for (const [key, role, name, b] of [["own", "owner", "Ibu Pemilik", null], ["ap", "admin_pusat", "Sinta Admin Pusat", null], ["mk", "marketing", "Dewi Marketing", null],
    ["cs", "central_cs", "Nia CS", null], ["fo", "fo_cashier", "Rina Kasir", b1], ["fo2", "fo_cashier", "Tomi Kasir", b2], ["au", "auditor", "Tari Auditor", null]] as const) {
    const email = `${key}.t090@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b! });
    people[key] = { email, staffId, acc: u.id, role, branch: b ?? undefined };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].branch }), fn);
  const k = () => crypto.randomUUID();
  const g = mockWabaGraphPort();
  const { wabaId } = await as("own", (db) => startWabaSignup(db, k(), { onboardingChannel: "cloud_api" }));
  await as("own", (db) => completeWabaSignup(db, wabaId, "code-verified", { port: g }));
  await as("own", (db) => addWaNumber(db, k(), wabaId, { branchId: b1, phoneNumber: "+6281211110001", phoneNumberId: "6100000001" }, { port: g }));
  await as("own", (db) => addWaNumber(db, k(), wabaId, { branchId: null, phoneNumber: "+6281211110002", phoneNumberId: "6100000002" }, { port: g }));
  await as("own", (db) => syncTemplates(db));
  const meta = "100000000000002";
  const now = Math.floor(Date.now() / 1000);
  const deliver = async (body: unknown) => {
    const raw = JSON.stringify(body);
    return receiveMetaWebhook(appPool, raw, signMeta(mockMetaAppSecret()!, raw));
  };
  await deliver(inboundText({ wabaId: meta, phoneNumberId: "6100000001" }, { id: "wamid.UIOPEN0001", from: "6281300000001", name: "Sari Sintetis", text: "Halo, apakah besok ada slot facial jam 10?", at: now - 600 }));
  await deliver(inboundText({ wabaId: meta, phoneNumberId: "6100000001" }, { id: "wamid.UIOLD00001", from: "6281300000002", name: "Mega Sintetis", text: "Terima kasih, sampai jumpa.", at: now - 26 * 3600 }));
  await deliver(inboundText({ wabaId: meta, phoneNumberId: "6100000002" }, { id: "wamid.UIBRAND001", from: "6281300000003", name: "Lia Sintetis", text: "Cabang terdekat dari Pondok Indah yang mana?", at: now - 300 }));
  await deliver(inboundText({ wabaId: meta, phoneNumberId: "6100000001" }, { id: "wamid.UIDONE0001", from: "6281300000004", name: "Ika Sintetis", text: "Oke sudah jelas.", at: now - 3600 }));
  const conv = async (wa: string) => (await h.admin.query(`select id from conversations where tenant_id = $1 and contact_wa_id = $2`, [t, wa])).rows[0].id as string;
  const conversations = { open: await conv("6281300000001"), closedWindow: await conv("6281300000002"), brand: await conv("6281300000003"), done: await conv("6281300000004") };
  await as("fo", (db) => updateConversation(db, conversations.done, { action: "close" }));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, conversations, authUrl, appUrl, db: h.dbName }));
  setKekRingForTests(undefined);
  await pool.end();
  await appPool.end();
});
