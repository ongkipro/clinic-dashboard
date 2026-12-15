// HYG-AUDIT-93: seed for tests/ui/site.spec.ts (KlinikMu's own site on SITE_HOST, DEC-219; synthetic, pnpm ui:run, not in pnpm test).
// No clinic: the site reads only vendor_identity(), so 0017's placeholder Profil Vendor is the starting state. The spec fills the
// profile itself through BOOKING_OTP_DB_URL (this throwaway database) to prove the footer and JSON-LD contact. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { startSeed } from "./_clinic";

it("seeds the site browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
