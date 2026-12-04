// HYG-AUDIT-61 round 2: seed for tests/ui/owner-grant.spec.ts (HYG-002, DEC-031 D7; synthetic, pnpm ui:run, not in pnpm test).
// A live clinic: the Owner "Ibu Ratna Pemilik Klinik" has granted Owner to the Finance member, who has not answered yet (the grant
// waits on Saya › Ganti Peran). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { assignRole } from "../../../src/modules/org/roles/roles";
import { startSeed } from "./_clinic";

it("seeds the owner-grant browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Aurelia Sintetis");
  await s.branch(t, "KMG", "Cabang Kemang");
  const owner = await s.person(t, "owner.grant@klinik-sintetis.test", "Ibu Ratna Pemilik Klinik", ["owner"]);
  const fin = await s.person(t, "keuangan.grant@klinik-sintetis.test", "Dewi Keuangan", ["finance"]);
  const r = await s.as(owner, (db) => assignRole(db, fin.staffId, "owner"));
  if (r.state !== "awaiting_confirmation") throw new Error(`owner grant not waiting: ${r.state}`);
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ ownerEmail: owner.email, financeEmail: fin.email, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
