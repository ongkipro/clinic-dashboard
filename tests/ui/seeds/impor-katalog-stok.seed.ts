// GAP-07 (HYG-AUDIT-63): seed for tests/ui/impor-katalog-stok.spec.ts (pnpm ui:run; not part of pnpm test). Synthetic data.
// A live clinic with one branch (KMG, Cabang Kemang), an Owner (TOTP in the browser) and a pharmacist at KMG; the catalog has one
// product (SRM-01 Serum Vitamin C, Rp250.000) that the spec's file updates. No stock yet. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { publish } from "../../../src/modules/catalog/catalog";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the GAP-07 import browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Impor Sintetis");
  const kmg = await s.branch(t, "KMG", "Cabang Kemang");
  const own = await s.person(t, "own.gap07@klinik-sintetis.test", "Ibu Pemilik", ["owner"]);
  const ph = await s.person(t, "ph.gap07@klinik-sintetis.test", "Sari Apoteker", ["pharmacist"], [kmg]);
  await s.as(own, (db) => publish(db, { kind: "product", code: "SRM-01" }, { name: "Serum Vitamin C", tax_category: "taxable_goods", tax_basis: "Barang kena pajak", normal_price: 250_000 }, "Produk baru"));
  writeFileSync(`${process.env.UI_OUT!}/seed.json`, JSON.stringify({ password: PASSWORD, people: { own: { email: own.email }, ph: { email: ph.email } }, tenantId: t, kmg, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
