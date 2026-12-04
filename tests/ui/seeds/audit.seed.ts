// HYG-AUDIT-61 round 2: seed for tests/ui/audit.spec.ts (T-008 / T-030 Log Audit; synthetic, pnpm ui:run, not in pnpm test).
// A live clinic, branch B1: the Owner "Ibu Ratna" also holds Manajer at B1 (a role that does not read the log), and a doctor whose
// clinical read and break-glass access with its reason are in the log (written through the audit writer). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { record } from "../../../src/modules/audit/audit";
import { startSeed } from "./_clinic";

it("seeds the audit browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Audit Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const owner = await s.person(t, "owner.audit@klinik-sintetis.test", "Ibu Ratna", ["owner"]);
  await s.person(t, owner.email, "Ibu Ratna", ["manager"], [b1]);
  const doc = await s.person(t, "dokter.audit@klinik-sintetis.test", "dr. Ayu", ["doctor"], [b1]);
  await s.as(doc, (db) => record(db, { action: "clinical_read", objectKind: "medical_record", objectId: crypto.randomUUID() }));
  await s.as(doc, (db) => record(db, { action: "break_glass", objectKind: "medical_record", objectId: crypto.randomUUID(), reason: "Pasien gawat, riwayat alergi diperlukan segera" }));
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ tenant: t, ownerEmail: owner.email, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
