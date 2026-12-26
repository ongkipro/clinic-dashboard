// Seed for tests/ui/situs-desain.spec.ts: the published site of situs.seed.ts, whose clinic holds the feature "Desain situs khusus" and has a preview of
// the example design. The spec opens the link (which marks the preview as seen) and switches the design on and off in the throwaway database.
import { readFileSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { previewToken } from "../../../src/modules/public-site/design-preview";
import { testClient } from "../../rls/harness";
import "./situs.seed";

it("gives the clinic a custom design to preview", async () => {
  const seed = JSON.parse(readFileSync(`${process.env.UI_OUT}/seed.json`, "utf8")) as { db: string; slug: string; tenantId: string };
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.pathname = `/${seed.db}`;
  const db = testClient({ connectionString: url.toString() });
  await db.connect();
  try {
    const account = (await db.query(`insert into auth_user (name, email, two_factor_enabled) values ('Platform Sintetis', 'platform.desain@klinik-sintetis.test', true) returning id`)).rows[0].id as string;
    const staff = (await db.query(`insert into vendor_staff (account_id, display_name) values ($1, 'Platform Sintetis') returning id`, [account])).rows[0].id as string;
    await db.query(`insert into tenant_feature_flags (tenant_id, flag_key, enabled, decision_ref, approved_by, reason) values ($1, 'site_custom_design', true, 'DEC-234', $2, 'Permintaan klinik sintetis')`, [seed.tenantId, account]);
    await db.query(`insert into tenant_site_designs (tenant_id, design_key, contract, created_by) values ($1, 'contoh-studio', 1, $2)`, [seed.tenantId, staff]);
    writeFileSync(`${process.env.UI_OUT}/desain.json`, JSON.stringify({ staff, token: previewToken({ slug: seed.slug, key: "contoh-studio", contract: 1 }) }));
  } finally {
    await db.end();
  }
});
