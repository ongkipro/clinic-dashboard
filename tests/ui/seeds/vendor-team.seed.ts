// HYG-AUDIT-61: in-repo seed for tests/ui/vendor-team.spec.ts (pnpm ui:run; not part of pnpm test).
// W12 seed for tests/ui/vendor-team.spec.ts (HYG-003; synthetic; no original seed survived). The first platform owner made the
// way `pnpm vendor:bootstrap` makes it (bootstrapFirstPlatformOwner on the owner role, allowlist 203.0.113.0/24, enforcement off);
// no TOTP: the browser enrols. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../../src/db/rls/context";
import { bootstrapFirstPlatformOwner } from "../../../src/db/vendor-bootstrap";
import { createHarness } from "../../rls/harness";

it("seeds the HYG-003 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const vendorUrl = h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE]));
  const password = "kuda-laut berenang 2026"; // synthetic
  const stamp = Date.now().toString(36);
  const po = `po.${stamp}@vendor-sintetis.test`;
  await bootstrapFirstPlatformOwner(h.ownerUrl(), { email: po, name: "Pemilik Platform", cidr: "203.0.113.0/24", label: "Kantor vendor", password, confirm: password });
  writeFileSync(`${out}/seed.json`, JSON.stringify({ po, password, stamp, authUrl, appUrl, vendorUrl, db: h.dbName }));
});
