// HYG-AUDIT-61 round 2: seed for tests/ui/context.spec.ts (T-030 Ganti Cabang / Peran / Klinik; synthetic, pnpm ui:run, not in pnpm test).
// One account (no TOTP role, so no enrolment) in two clinics: "PT Klinik Aurora Sintetis" (first membership) as BC and Terapis at
// Kemang and Senopati, and "PT Klinik Bening Sintetis" with one role (BC). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { startSeed } from "./_clinic";

it("seeds the context browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const a = await s.clinic("PT Klinik Aurora Sintetis");
  const kemang = await s.branch(a, "KMG", "Cabang Kemang");
  const senopati = await s.branch(a, "SNP", "Cabang Senopati");
  const email = "rina.konteks@klinik-sintetis.test";
  await s.person(a, email, "Rina Konteks", ["bc", "therapist"], [kemang, senopati]);
  const b = await s.clinic("PT Klinik Bening Sintetis");
  await s.person(b, email, "Rina Konteks", ["bc"], [await s.branch(b, "BTR", "Cabang Bintaro")]);
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ email, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
