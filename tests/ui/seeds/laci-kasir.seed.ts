// Seed of tests/ui/laci-kasir.spec.ts (pnpm ui:run; not part of pnpm test; synthetic data only). One live clinic, one branch, one product, five cashiers. Sari
// has an open shift that a card payment opened: no cash in it and no drawer named. Doni counted and divided: Rp500.000 waits. Rina and Tika each
// left Rp300.000 in the drawer, then worked at another one and counted Rp200.000 there, which is not divided yet. Rina has two bills to take money for, Sari one.
// Lia has no shift; her patient waits to pay a DP and owes money at a second branch. Another patient owes money at this branch.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { handOver } from "../../../src/modules/accounting/cash/cash";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { openShift, submitShiftCount } from "../../../src/modules/cashier/shifts/shifts";
import { publish } from "../../../src/modules/catalog/catalog";
import { saveItem } from "../../../src/modules/inventory/stock";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { changeSetting } from "../../../src/modules/settings/settings";
import { PASSWORD, type Person, startSeed } from "./_clinic";

it("seeds the drawer question browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const k = () => crypto.randomUUID();
  const t = await s.clinic("PT Klinik Laci Sintetis");
  const b = await s.branch(t, "KMG", "Cabang Kemang");
  const own = await s.person(t, "own.laci@klinik-sintetis.test", "Ibu Pemilik", ["owner"]);
  const ph = await s.person(t, "ph.laci@klinik-sintetis.test", "apt. Maya", ["pharmacist"], [b]);
  const fh = await s.person(t, "fh.laci@klinik-sintetis.test", "dr. Hana PJ", ["facility_head"], [b]);
  const cashier = (key: string, name: string) => s.person(t, `${key}.laci@klinik-sintetis.test`, name, ["fo_cashier"], [b]);
  const rina = await cashier("rina", "Rina Kasir"), doni = await cashier("doni", "Doni Kasir"), sari = await cashier("sari", "Sari Kasir"), tika = await cashier("tika", "Tika Kasir"), lia = await cashier("lia", "Lia Kasir");
  const item = (await s.as(own, (db) => publish(db, { kind: "product", code: "LC-SRM" }, { name: "Serum Vitamin C", tax_category: "non_object", tax_basis: "Barang", normal_price: 100_000 } as never, "Produk"))).itemId;
  await s.as(ph, (db) => saveItem(db, k(), null, { catalogItemId: item, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const bill = async (p: Person, qty: number) => {
    const { invoiceId } = await s.as(p, (db) => openKasirInvoice(db, k(), { counter: true }));
    await s.as(p, (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: item, quantity: qty }]));
    return invoiceId;
  };
  // before any float waits, so her shift goes on with none
  const first = await bill(sari, 1);
  await s.as(sari, (db) => receivePayment(db, k(), first, [{ method: "edc", amount: 100_000, details: { card_type: "Debit", bank: "BCA" } } as never]));
  const counted = async (p: Person, cash: number) => {
    const { shiftId } = await s.as(p, (db) => openShift(db, k(), { openingFloat: cash, from: null }));
    await s.as(p, (db) => submitShiftCount(db, k(), shiftId, { countedCash: cash, first: true }));
    return shiftId;
  };
  const leaves = async (p: Person, cash: number) => {
    const shift = await counted(p, cash);
    await s.as(p, (db) => handOver(db, k(), shift, { toBank: 0, toPetty: 0, receivedBy: null, note: null }));
  };
  await leaves(doni, 500_000);
  for (const p of [rina, tika]) { await leaves(p, 300_000); await counted(p, 200_000); }
  const bills = { cash: await bill(rina, 2), card: await bill(rina, 3), joined: await bill(sari, 4) };
  // the other doors that take cash: a patient of this branch with a booking that waits for its DP, and a debt at a second branch
  const svc = await s.as(own, (db) => publish(db, { kind: "service", code: "LC-DP" }, {
    name: "Konsultasi Kulit", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    booking_dp_enabled: true, booking_dp_amount: 200_000 } as never, "Layanan baru"));
  if (svc.approvalId) await s.as(fh, (db) => decideApproval(db, svc.approvalId!, true));
  await s.as(own, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
  const id = k().replace(/-/g, ""), q = (text: string, args: unknown[]) => s.h.admin.query(text, args).then((x) => x.rows[0]?.id as string);
  const person = (mrn: string, name: string, id: string) => q(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
    values ($1, $6, $7, '1992-04-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $5, 'fo_cashier') returning id`, [t, b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), lia.staffId, mrn, name]);
  const patient = await person("RM-0000000067701", "Ayu Pratiwi", id);
  await s.h.admin.query(`alter table appointments disable trigger appointments_guard`);
  await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    values ($1, $2, $3, $4, $5, date_trunc('hour', now()) + interval '3 days', date_trunc('hour', now()) + interval '3 days 30 minutes', 'booked', 'phone', $6, 'fo_cashier') returning id`, [t, b, patient, svc.versionId, own.staffId, lia.staffId]);
  await s.h.admin.query(`alter table appointments enable always trigger appointments_guard`);
  const b2 = await s.branch(t, "MTG", "Cabang Menteng");
  const owes = async (branch: string, who: string) => {
    const visit = await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, branch, who, own.staffId]);
    return q(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as) values ($1, $2, $3, $4, 150000, $5, $6, 'owner') returning id`, [t, branch, who, visit, `rc-${k()}`, own.staffId]);
  };
  await owes(b2, patient);
  const debt = await owes(b, await person("RM-0000000067702", "Bunga Lestari", k().replace(/-/g, "")));
  writeFileSync(`${process.env.UI_OUT!}/seed.json`, JSON.stringify({ password: PASSWORD, people: { rina, sari, tika, lia }, bills, patient, debt, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
