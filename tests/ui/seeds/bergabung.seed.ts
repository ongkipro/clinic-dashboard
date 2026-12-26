// Seed for tests/ui/bergabung.spec.ts (joining a clinic and the team; synthetic, pnpm ui:run, not in pnpm test): a live clinic with an Owner and
// one Pemilik Platform, both without an authenticator (the spec enrols). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { VENDOR_GROUP_ROLE } from "../../../src/db/rls/context";
import { bootstrapFirstPlatformOwner } from "../../../src/db/vendor-bootstrap";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the joining browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Gabung Sintetis");
  await s.branch(t, "KMG", "Cabang Kemang");
  const owner = await s.person(t, "owner.gabung@klinik-sintetis.test", "Ibu Ratna", ["owner"]);
  const po = "po.gabung@vendor-sintetis.test";
  await bootstrapFirstPlatformOwner(s.h.ownerUrl(), { email: po, name: "Pemilik Platform", cidr: "203.0.113.0/24", label: "Kantor vendor", password: PASSWORD, confirm: PASSWORD });
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({
    password: PASSWORD, owner: owner.email, platform: po, authUrl: s.authUrl, appUrl: s.appUrl, vendorUrl: s.h.urlAs(await s.h.createLoginRole("", [VENDOR_GROUP_ROLE])), db: s.h.dbName,
  }));
  await s.close();
});
