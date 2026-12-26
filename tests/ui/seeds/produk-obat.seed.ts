// Seed of tests/ui/produk-obat.spec.ts (pnpm ui:run; not part of pnpm test; synthetic data only). One live clinic, one branch. Ayu Resep: a facial chosen and
// paid, then a signed prescription of a cream and a tablet that no bill has. Budi Darurat: a prescription only. The apotek has stock of both, and of a sachet.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { openExam } from "../../../src/modules/clinical/exam/exam";
import { createDepot, transferBetweenDepots } from "../../../src/modules/inventory/depots/depots";
import { receiveStock, saveItem } from "../../../src/modules/inventory/stock";
import { addPrescriptionItem, confirmSelection, createPrescription, signPrescription } from "../../../src/modules/pharmacy/pharmacy";
import { stepUpForTests } from "../../support/step-up";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the product and medicine bill browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const q = (sql: string, args: unknown[] = []) => s.h.admin.query(sql, args);
  const k = () => crypto.randomUUID();
  const t = await s.clinic("PT Klinik Obat Sintetis");
  const b = await s.branch(t, "KMG", "Cabang Kemang");
  const own = await s.person(t, "own.obat@klinik-sintetis.test", "Ibu Pemilik", ["owner"]);
  const staff = (key: string, name: string, role: "facility_head" | "doctor" | "bc" | "fo_cashier" | "pharmacist") => s.person(t, `${key}.obat@klinik-sintetis.test`, name, [role], [b]);
  const fh = await staff("fh", "dr. Penanggung Jawab", "facility_head");
  const doc = await staff("doc", "dr. Maya", "doctor");
  const bc = await staff("bc", "Bela Pendamping", "bc");
  const fo = await staff("fo", "Lina Front Office", "fo_cashier");
  const ph = await staff("ph", "Apoteker Sari", "pharmacist");
  const facial = await s.as(own, (db) => publish(db, { kind: "service", code: "PO-FAC" }, {
    name: "Facial Hidrasi", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 250_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (facial.approvalId) await s.as(fh, (db) => decideApproval(db, facial.approvalId!, true));
  const store = (await q(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [t, b])).rows[0].id as string;
  const { depotId: apotek } = await s.as(ph, (db) => createDepot(db, k(), { branchId: null, name: "Apotek Utama", kind: "apotek" }));
  const product = async (code: string, name: string, price: number) => {
    const v = await s.as(own, (db) => publish(db, { kind: "product", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: price } as never, "Produk"));
    const { itemId } = await s.as(ph, (db) => saveItem(db, k(), null, { catalogItemId: v.itemId, unit: "btl", storage: "ruang", highValue: false, active: true }));
    const { batchId } = await s.as(ph, (db) => receiveStock(db, k(), null, { itemId, batchNo: `${code}-1`, expiry: new Date(Date.now() + 300 * 86_400_000).toISOString().slice(0, 10), quantity: "50", reason: "stok_awal" }));
    await s.as(ph, (db) => transferBetweenDepots(db, k(), { fromDepotId: store, toDepotId: apotek, lines: [{ batchId, quantity: "40" }] }));
    return v;
  };
  const cream = await product("PO-KRM", "Krim Malam", 95_000);
  const tablet = await product("PO-TAB", "Tablet Vitamin", 40_000);
  await product("PO-SUN", "Sunscreen Sachet", 25_000);

  const visit = async (name: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const p = (await q(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1992-03-14', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $3, $6, 'fo_cashier') returning id`,
      [t, name, b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), fo.staffId])).rows[0].id as string;
    const v = (await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, p, fo.staffId])).rows[0].id as string;
    await s.as(doc, (db) => openExam(db, k(), v));
    return { p, v };
  };
  const prescribe = async (v: string, versions: string[]) => {
    const { prescriptionId } = await s.as(doc, (db) => createPrescription(db, k(), v));
    for (const x of versions) await s.as(doc, (db) => addPrescriptionItem(db, k(), prescriptionId, { catalogVersionId: x, quantity: "1", externalUse: false, signa: "1 kali sehari" }));
    await s.withSecondFactor(doc, () => s.as(doc, (db) => signPrescription(db, k(), prescriptionId, stepUpForTests())));
  };
  const ayu = await visit("Ayu Resep");
  await s.as(bc, (db) => confirmSelection(db, k(), ayu.v, { items: [{ catalogVersionId: facial.versionId, quantity: "1" }] }));
  const { invoiceId } = await s.as(fo, (db) => openKasirInvoice(db, k(), { patientId: ayu.p, visitId: ayu.v }));
  await s.as(fo, (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: facial.itemId, quantity: 1 }]));
  await s.as(fo, (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: 250_000, cashTendered: 250_000 }]));
  await prescribe(ayu.v, [cream.versionId, tablet.versionId]);
  const budi = await visit("Budi Darurat");
  await prescribe(budi.v, [cream.versionId]);
  const waiting = async (v: string, item: string) => (await q(`select d.id from dispensings d join stock_items i on i.id = d.stock_item_id where d.visit_id = $1 and i.catalog_item_id = $2`, [v, item])).rows[0].id as string;
  const items = { ayuCream: await waiting(ayu.v, cream.itemId), ayuTablet: await waiting(ayu.v, tablet.itemId), budiCream: await waiting(budi.v, cream.itemId) };

  writeFileSync(`${process.env.UI_OUT!}/seed.json`, JSON.stringify({ password: PASSWORD, people: { fo, ph }, tenantId: t, branch: b, visits: { ayu: ayu.v, budi: budi.v }, items, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
