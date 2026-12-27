// Seed of tests/ui/data-penyedia.spec.ts (0655; synthetic, pnpm ui:run, not in pnpm test): a live clinic with its owner, who enrols the second factor in the
// browser, and a cashier, who may not open the page. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the Data Penyedia browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Penyedia Sintetis");
  const b = await s.branch(t, "KMG", "Cabang Kemang");
  const owner = await s.person(t, "owner.penyedia@klinik-sintetis.test", "Ibu Pemilik", ["owner"]);
  const cashier = await s.person(t, "fo.penyedia@klinik-sintetis.test", "Rina Kasir", ["fo_cashier"], [b]);
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ password: PASSWORD, owner: owner.email, cashier: cashier.email, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
