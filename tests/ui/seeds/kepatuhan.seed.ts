// HYG-AUDIT-61 round 2: seed for tests/ui/kepatuhan.spec.ts (T-019 Register Kepatuhan, PR-97; synthetic, pnpm ui:run, not in pnpm test).
// A live clinic with an Owner and a Finance member (tax/accounting evidence), no evidence filed yet; the vendor's PSE registration
// waits for the vendor's own approval (vendor_evidence_items 'submitted', status only on the clinic side). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { startSeed } from "./_clinic";

it("seeds the kepatuhan browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Patuh Sintetis");
  await s.branch(t, "KMG", "Cabang Kemang");
  const owner = await s.person(t, "owner.patuh@klinik-sintetis.test", "Ibu Ratna", ["owner"]);
  const fin = await s.person(t, "keuangan.patuh@klinik-sintetis.test", "Dewi Keuangan", ["finance"]);
  await s.h.admin.query(`insert into vendor_evidence_items (obligation_key, state, file_sha256) values ('vendor_pse', 'submitted', $1) on conflict (obligation_key) do nothing`, ["b".repeat(64)]);
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ ownerEmail: owner.email, financeEmail: fin.email, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
