// HYG-AUDIT-61 round 2: seed for tests/ui/persetujuan.spec.ts (T-015 Persetujuan, PR-44; synthetic, pnpm ui:run, not in pnpm test).
// Clinic A (Owner "Ibu Ratna", Manajer and apoteker "Sari Apoteker" at Kemang, an FO/kasir): waiting requests — a stock adjustment
// by Sari ("Selisih opname 3 botol"), a cash refund of Rp1.250.000 by the FO (SET-11 default: the Owner decides) and the manager's
// own attribution correction. Clinic B: an Owner with nothing waiting. Requests go through requestApproval. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { requestApproval } from "../../../src/modules/approvals/approvals";
import { startSeed } from "./_clinic";

it("seeds the persetujuan browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Persetujuan Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const owner = await s.person(t, "owner.setuju@klinik-sintetis.test", "Ibu Ratna", ["owner"]);
  const mgr = await s.person(t, "manajer.setuju@klinik-sintetis.test", "Budi Manajer", ["manager"], [b1]);
  const ph = await s.person(t, "apoteker.setuju@klinik-sintetis.test", "Sari Apoteker", ["pharmacist"], [b1]);
  const fo = await s.person(t, "kasir.setuju@klinik-sintetis.test", "Rina Kasir", ["fo_cashier"], [b1]);
  const stock = await s.as(ph, (db) => requestApproval(db, { type: "stock_adjustment", subjectKind: "stock_count", subjectId: crypto.randomUUID(), reason: "Selisih opname 3 botol" }));
  const refund = await s.as(fo, (db) => requestApproval(db, { type: "refund_exception", subjectKind: "refund", subjectId: crypto.randomUUID(), reason: "Pasien membatalkan paket", amountRupiah: 1_250_000 }));
  const mine = await s.as(mgr, (db) => requestApproval(db, { type: "attribution_correction", subjectKind: "attribution", subjectId: crypto.randomUUID(), reason: "BC penutup salah dicatat" }));
  const e = await s.clinic("PT Klinik Sepi Sintetis");
  await s.branch(e, "BTR", "Cabang Bintaro");
  const empty = await s.person(e, "owner.sepi@klinik-sintetis.test", "Ibu Laras", ["owner"]);
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ ownerEmail: owner.email, managerEmail: mgr.email, emptyOwnerEmail: empty.email, stock, refund, mine,
    authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
