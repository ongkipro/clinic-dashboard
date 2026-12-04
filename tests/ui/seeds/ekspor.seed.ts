// HYG-AUDIT-61 round 2: seed for tests/ui/ekspor.spec.ts (T-122 Ekspor Data Klinik, PR-52; synthetic, pnpm ui:run, not in pnpm test).
// A live clinic: Owner and Admin Pusat; a patient whose name is the sentinel, registered by the FO through the real writer under the
// server's KEK (KEK_FILE from the runner); one export the Owner requested (stepUpForTests; the second factor is set only around the
// request) and the export worker built, so it is "Siap diunduh". The bytes stay in the database (no OBJECT_STORE_*). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { requestTenantExport } from "../../../src/modules/export/tenant.export";
import { normaliseIdentity, registerPatient, sealIdentity } from "../../../src/modules/patients/patients";
import { runExportWorkerOnce } from "../../../src/workers/export";
import { stepUpForTests } from "../../support/step-up";
import { startSeed } from "./_clinic";

it("seeds the ekspor browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Ekspor Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const owner = await s.person(t, "owner.t122@klinik-sintetis.test", "Ibu Ratna", ["owner"]);
  const ap = await s.person(t, "ap.t122@klinik-sintetis.test", "Admin Pusat Sintetis", ["admin_pusat"]);
  const fo = await s.person(t, "fo.t122@klinik-sintetis.test", "Rina Kasir", ["fo_cashier"], [b1]);
  const sentinel = "SENTINEL_EKSPOR_UI_122";
  await s.as(fo, async (db) => {
    const sealed = await sealIdentity(db, t, "nik", normaliseIdentity("nik", "3171019700000122")!);
    const r = await registerPatient(db, { full_name: sentinel, birth_date: "1991-02-03", sex: "female", phone: "081277701220", identity_type: "nik", religion: "islam",
      occupation: "Karyawan", education: "s1", marital_status: "kawin" }, sealed, "new");
    if (!r.ok) throw new Error(`registration failed: ${r.code}`);
  });
  const { id } = await s.withSecondFactor(owner, () => s.as(owner, (db) => requestTenantExport(db, crypto.randomUUID(), stepUpForTests())));
  const built = await runExportWorkerOnce(s.app);
  if (built.kind !== "ready" || built.exportId !== id) throw new Error(`export not ready: ${JSON.stringify(built)}`);
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({
    password: "kuda-laut berenang 2026", people: { owner: { email: owner.email }, ap: { email: ap.email } }, readyExportId: id, sentinel,
    authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName,
  }));
  await s.close();
});
