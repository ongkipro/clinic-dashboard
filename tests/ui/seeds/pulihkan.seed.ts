// W21 IAM-15: seed for tests/ui/pulihkan.spec.ts (Pulihkan Akses; synthetic, pnpm ui:run, not in pnpm test). A live clinic with an Owner
// (enrols 2FA on first sign-in in the spec) and a front-desk staff member "Dewi Kasir" who has "lost" access. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { startSeed } from "./_clinic";

it("seeds the pulihkan browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Pulih Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const owner = await s.person(t, "owner.w21@klinik-sintetis.test", "Ibu Ratna", ["owner"]);
  const fo = await s.person(t, "fo.w21@klinik-sintetis.test", "Dewi Kasir", ["fo_cashier"], [b1]);
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({
    password: "kuda-laut berenang 2026", people: { owner: { email: owner.email }, fo: { email: fo.email, staffId: fo.staffId, name: "Dewi Kasir" } },
    authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName,
  }));
  await s.close();
});
