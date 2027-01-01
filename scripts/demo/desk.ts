// What happens behind the visits in the eight weeks of the demo (HYG-DEMO-1): purchasing and stock, money out, commission, leads and
// messages, complaints and safety, papers, and the nightly work of the worker. Real commands on the clock of clock.ts, as life.ts.
import type pg from "pg";
import { recordGatewaySettlement } from "../../src/modules/accounting/subledgers/subledgers.ts";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting.ts";
import { decideApproval } from "../../src/modules/approvals/approvals.ts";
import { publish } from "../../src/modules/catalog/catalog.ts";
import { requestRecordCopy } from "../../src/modules/clinical/records/records.ts";
import { flagComplaint, noteComplaint, resolveComplaint, takeComplaint } from "../../src/modules/clinical/complaints/complaints.ts";
import { addComplaintContact, followedComplaint, setComplaintSubject } from "../../src/modules/clinical/complaints/followed.ts";
import { openBatch, submitBatch, markBatchPaid } from "../../src/modules/commission/commission.ts";
import { recordPaper, runPaperReminders } from "../../src/modules/compliance/papers.ts";
import { saveSegment } from "../../src/modules/crm/campaigns/campaigns.ts";
import { verifyAftercareOtp } from "../../src/modules/crm/aftercare/aftercare.ts";
import { makePageLink } from "../../src/modules/crm/patient-page/links.ts";
import { askClinic, confirmVisit, sendAnswers } from "../../src/modules/crm/patient-page/page.ts";
import { followupList, updateFollowup } from "../../src/modules/crm/followups/followups.ts";
import { runFollowupScan, runReferralThanksScan } from "../../src/modules/crm/followups/scan.ts";
import { recordReferral } from "../../src/modules/crm/referrals/referrals.ts";
import { answerCheck, recordCheckCall, sendCheck } from "../../src/modules/clinical/online/checks.ts";
import { runOnlineCheckScan } from "../../src/modules/clinical/online/scan.ts";
import { thankReferral } from "../../src/modules/promo/vouchers.ts";
import { changeSetting } from "../../src/modules/settings/settings.ts";
import { asset } from "./fill.ts";
import { createLead, type LeadSource, type LostReason, saveCampaign, setLeadStage } from "../../src/modules/crm/leads/leads.ts";
import { saveTemplate } from "../../src/modules/documents/documents.ts";
import { recordExpense, saveExpenseCategory } from "../../src/modules/expenses/expenses.ts";
import { runStockAlertScan } from "../../src/modules/inventory/alerts/alerts.ts";
import { receiveCosted } from "../../src/modules/inventory/costing/costing.ts";
import { setProfile } from "../../src/modules/inventory/groups.ts";
import { getTransfer, sendToBranch } from "../../src/modules/inventory/depots/depots.ts";
import { receiveChecked } from "../../src/modules/inventory/transfers/transfers.ts";
import { countDue, noteCountLine } from "../../src/modules/inventory/counts/counts.ts";
import { saveDisposalPapers } from "../../src/modules/inventory/papers/papers.ts";
import { takeSample } from "../../src/modules/inventory/samples.ts";
import { disposeBatch, getCount, openVial, recordCount, saveItem, startCount, submitCount } from "../../src/modules/inventory/stock.ts";
import { ack, list as notificationList } from "../../src/modules/notifications/notifications.ts";
import { addClosure } from "../../src/modules/org/branches/branches.ts";
import { inboundText } from "../../src/modules/messaging/inbox/fixtures.ts";
import { inboxList, receiveMetaWebhook, sendInboxMessage, syncTemplates, updateConversation } from "../../src/modules/messaging/inbox/inbox.ts";
import { mockInboxPort, mockMetaAppSecret, signMeta } from "../../src/modules/messaging/inbox/mock.ts";
import { addNote, saveQuickReply } from "../../src/modules/messaging/inbox/replies.ts";
import { mockWabaGraphPort } from "../../src/modules/messaging/waba/mock.ts";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../src/modules/messaging/waba/waba.ts";
import { addCredentialFile } from "../../src/modules/org/licences/files.ts";
import { recordCredential, runCredentialAlerts } from "../../src/modules/org/licences/licences.ts";
import { invite, setStaffPhone } from "../../src/modules/org/staff/staff.ts";
import { extendPackage } from "../../src/modules/packages/extension.ts";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry.ts";
import { runInstalmentReminderScan } from "../../src/modules/packages/schedules/scan.ts";
import {
  cancelPurchaseOrder, receiveGoods, recordCreditNote, recordInvoice, recordPayment, requestPurchaseOrderApproval, savePurchaseOrder, sendPurchaseOrder,
} from "../../src/modules/purchasing/payables/payables.ts";
import { saveProcessor } from "../../src/modules/privacy/privacy.ts";
import { logDsr, verifyDsrIdentity } from "../../src/modules/privacy/requests/db.ts";
import { listReturns, returnableBatches, returnToSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers.ts";
import { recordCompetence, recordDelegation } from "../../src/modules/safety/delegation.ts";
import { setKitList, setPlace } from "../../src/modules/safety/registers.ts";
import { handleIncident, recordEntry, reportIncident, runDueScan, setSchedule } from "../../src/modules/safety/safety.ts";
import { startOutage } from "../../src/modules/scheduling/outages/outages.ts";
import { addLeave } from "../../src/modules/scheduling/rosters/rosters.ts";
import { followUpCalls, recordCall } from "../../src/modules/treatment/calls.ts";
import { setIntervalRule } from "../../src/modules/treatment/intervals.ts";
import { runOutboxBatch } from "../../src/workers/outbox.ts";
import { key, type Planned, series, type timeline, type visitSteps, wib, type World } from "./life.ts";

const one = async (db: pg.ClientBase, sql: string, args: unknown[]) => (await db.query<{ id: string }>(sql, args)).rows[0]?.id;

/** Posts every waiting event to the ledger, as the worker does. */
export async function drainOutbox(pool: pg.Pool) {
  const sum = { skipped: 0, failed: 0 };
  for (let i = 0; i < 200; i++) {
    const [b] = await runOutboxBatch(pool, [ledgerPostingConsumer], { worker: "hyg-demo-seed", limit: 200, leaseSeconds: 60 });
    sum.skipped += b.skipped;
    sum.failed += b.failed;
    if (b.done + b.skipped + b.failed === 0) break;
  }
  if (sum.failed > 0) throw new Error(`demo seed outbox ledger posting had ${sum.failed} failed event(s)`);
  return sum;
}

/** The daily scans of src/workers/runner.ts: reminders, follow-ups and notifications of that day. */
export async function dailyScans(pool: pg.Pool, today: string) {
  await runCredentialAlerts(pool, today);
  await runDueScan(pool, today);
  await runStockAlertScan(pool);
  await runPackageExpiryScan(pool, today);
  await runInstalmentReminderScan(pool, today);
  await runPaperReminders(pool, today);
  await runFollowupScan(pool, today);
  await runReferralThanksScan(pool, today);
  await runOnlineCheckScan(pool);
}

const CONVERSATIONS = [
  { name: "Sinta Maulani", text: "Halo, apakah besok masih ada jadwal facial jam 10?", ago: 25, state: "open" },
  { name: "Melati Andayani", text: "Kak, setelah laser boleh pakai sabun biasa?", ago: 70, state: "answered" },
  { name: "Rere Kusnadi", text: "Harga paket facial 5 sesi berapa ya?", ago: 190, state: "answered" },
  { name: "Yanti Mulyono", text: "Terima kasih infonya, sampai jumpa hari Sabtu.", ago: 27 * 60, state: "closed" },
  { name: "Doni Prakoso", text: "Apakah bisa konsultasi untuk bekas jerawat?", ago: 9, state: "open" },
] as const;

// Balasan Cepat of the clinic (VF-1): the blanks are filled in when the answer is written.
const QUICK_REPLIES = [
  ["Salam pembuka", "Halo {nama}, terima kasih sudah menghubungi {cabang}. Ada yang bisa kami bantu?"],
  ["Cara booking", "Halo {nama}, pilih sendiri layanan dan jamnya di sini: {link_booking}. Balas pesan ini bila perlu dibantu."],
  ["Konsultasi dulu", "Perawatan yang sesuai ditentukan dokter setelah melihat kulit Anda. Kami bisa buatkan jadwal konsultasi di {cabang}. Hari apa yang cocok?"],
  ["Datang lebih awal", "Mohon datang 10 menit sebelum jam janji di {cabang}. Bila perlu mengubah jadwal, balas pesan ini."],
] as const;

/** Grown-ups with a finished visit at their own branch before a day, the latest first, nobody twice. Who comes on which day follows the weekday of the seed, so a step that
 *  needs somebody the branch knows takes the person here and not by a number of the list. */
export function visitors(w: Pick<World, "patients">, planned: Planned[]) {
  const taken = new Set<number>();
  return (before: number, branch: string, treatment = "") => {
    const p = planned.filter((x) => x.day < before && x.plan.branch === branch && w.patients[x.plan.patient].home === branch && !w.patients[x.plan.patient].guardian
      && !taken.has(x.plan.patient) && x.plan.service.startsWith(treatment)).reduce<Planned | null>((a, x) => (a && a.day >= x.day ? a : x), null);
    if (!p) throw new Error(`demo seed: nobody had a visit${treatment ? ` (${treatment})` : ""} before day ${before}`);
    taken.add(p.plan.patient);
    return p.plan.patient;
  };
}

export function desk(w: World, t: ReturnType<typeof timeline>, steps: ReturnType<typeof visitSteps>, planned: Planned[]) {
  const { as } = w;
  const { OWN, MGR, FH, FIN, CS, MKT, PUR, PH, RO, AP } = w.staff;
  const r = series(9001);
  const visitor = visitors(w, planned);
  const at = (d: number, hhmm: string) => wib(w.day(d), hhmm);
  const first = -w.days;
  const cost = (code: string) => w.costs.get(code)!;
  const file = (title: string) => ({ fileName: `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf`, content: w.pdf(title) });
  const out = { expenses: 0, leads: 0, complaints: 0, incidents: 0 };
  const category = new Map<string, string>();
  let toxin = "";
  let noComplaint: Record<string, boolean> = {};
  let second = "";

  // ── Before the doors open ──
  t.plan(at(first - 1, "12:00"), async () => {
    noComplaint = Object.fromEntries((await w.owner.query<{ code: string }>(`select code from followup_call_questions()`)).rows.map((q) => [q.code, false]));
    for (const [name, meaning] of [["Operasional Cabang"], ["Listrik & Utilitas"], ["Sewa Tempat", "rent"], ["Gaji Staf", "salary"], ["Iklan & Promosi", "clinic"], ["Kebersihan"], ["Perlengkapan Klinik"], ["Konsumsi Staf"]] as [string, "rent" | "salary" | "clinic" | undefined][])
      category.set(name, (await as(FIN, (db) => saveExpenseCategory(db, key(), null, { name, ...(meaning ? { meaning } : {}) }))).categoryId); // the meaning: its place in Laba per Cabang (0526)
    second = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "CV Sarana Medika Sintetis", contactName: "Lukas Hadi", phone: "+6281100009002", email: "order@sarana-sintetis.test", address: "Jl. Industri Sintetis No. 5, Bekasi", paymentTermsDays: 14, active: true }))).supplierId;
    // Materials: a vial that is opened and used for some hours, and small goods.
    for (const m of [
      { code: "MAT-TOXIN", name: "Toksin Botulinum 50 U", unit: "U", vial: "50", high: true, cost: 14_000, qty: "600", expiry: 40, storage: "dingin" as const },
      { code: "MAT-HA", name: "Asam Hialuronat Ampul", unit: "ml", vial: "1", high: true, cost: 320_000, qty: "30", expiry: 150, storage: "sejuk" as const },
      { code: "MAT-GAUZE", name: "Kasa Steril", unit: "pcs", vial: null, high: false, cost: 1_500, qty: "900", expiry: 500, storage: "ruang" as const },
      { code: "MAT-GEL", name: "Gel Pendingin", unit: "g", vial: null, high: false, cost: 120, qty: "5000", expiry: 18, storage: "ruang" as const },
    ]) {
      const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: m.code }, { name: m.name, tax_category: "taxable_goods", tax_basis: "Bahan tindakan", normal_price: 1_000 }, "Bahan demo"))).itemId;
      const item = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: m.unit, ...(m.vial ? { vialSize: m.vial, openedUseHours: 24 } : {}), storage: m.storage, highValue: m.high, active: true }))).itemId;
      w.stock.set(m.code, item);
      w.costs.set(m.code, m.cost);
      for (const branch of [w.b1, w.b2]) {
        const { batchId } = await as(PH, (db) => receiveCosted(db, key(), branch, { itemId: item, batchNo: `${m.code.slice(4, 7)}-${branch === w.b1 ? "KMG" : "MNT"}-01`, expiry: w.day(m.expiry), quantity: String(Number(m.qty) * Math.ceil(w.days / 56)), reason: "stok_awal", unitCost: m.cost }), { branchId: branch });
        if (m.code === "MAT-TOXIN" && branch === w.b1) toxin = batchId;
      }
    }
    // Two medicines that only a doctor may give; their registration numbers are invented.
    for (const m of [{ code: "OBT-TRET", name: "Krim Tretinoin 0,05%", price: 95_000, cost: 42_000, no: "DKL0000000001A1" }, { code: "OBT-KLIN", name: "Gel Klindamisin 1%", price: 85_000, cost: 38_000, no: "DKL0000000002A1" }]) {
      const pub = await as(OWN, (db) => publish(db, { kind: "product", code: m.code }, { name: m.name, tax_category: "taxable_goods", tax_basis: "Obat", normal_price: m.price }, "Obat demo"));
      const item = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: pub.itemId, unit: "tube", storage: "ruang", highValue: false, active: true, registrationNo: m.no }))).itemId;
      await as(PH, (db) => setProfile(db, key(), item, { group: "prescription" }));
      w.products.set(m.code, { itemId: pub.itemId, versionId: pub.versionId, price: m.price });
      w.stock.set(m.code, item);
      w.costs.set(m.code, m.cost);
      for (const branch of [w.b1, w.b2])
        await as(PH, (db) => receiveCosted(db, key(), branch, { itemId: item, batchNo: `${m.code.slice(4)}-01`, expiry: w.day(330), quantity: String(30 * Math.ceil(w.days / 56)), reason: "stok_awal", unitCost: m.cost }), { branchId: branch });
    }
    // The days between two laser treatments and the call afterwards, confirmed by the responsible doctor.
    for (const code of ["SVC-LASER-PICO", "SVC-INJ-TOXIN"])
      await as(FH, (db) => setIntervalRule(db, key(), w.services.get(code)!.itemId, { minDays: 14, moments: [{ day: 3, by: "telepon" }], source: "Kesepakatan dokter klinik demo", from: w.day(first - 1), seen: null }));
    w.letter = (await as(AP, (db) => saveTemplate(db, key(), null, { kind: "letter", letterType: "surat_keterangan", name: "Surat Keterangan Istirahat", paper: "a4",
      body: "{{klinik.nama}}\nSURAT KETERANGAN\nTanggal {{tanggal}}\nMenerangkan bahwa {{pasien.nama}} ({{pasien.no_rm}}) telah diperiksa dan memerlukan istirahat.\n\n{{dokter.nama}}\nSIP {{dokter.sip}}" }))).versionId;
    await as(MGR, (db) => setSchedule(db, key(), w.b1, { deviceId: w.laser, kind: "calibration", intervalDays: 180, nextDueOn: w.day(9) }));
    await as(MGR, (db) => setSchedule(db, key(), w.b1, { deviceId: w.laser, kind: "maintenance", intervalDays: 30, nextDueOn: w.day(-32) }));
  });

  // ── Money out ──
  const expense = (d: number, hhmm: string, branch: string, name: string, amount: number, funding: "bank" | "petty_cash" | "unpaid", description: string) =>
    t.plan(at(d, hhmm), async () => {
      const petty = funding === "petty_cash";
      await as(petty ? MGR : FIN, (db) =>
        recordExpense(db, key(), branch, { categoryId: category.get(name)!, businessDate: w.day(d), amount, funding, description, ...(petty ? { receipt: file(`Nota ${description}`) } : {}), ...(funding === "unpaid" ? { supplierId: second } : {}) }), { branchId: branch });
      out.expenses++;
    });
  const smallThings = [["Konsumsi Staf", "Air minum dan makan siang tim"], ["Perlengkapan Klinik", "Tisu, kapas dan sarung tangan"], ["Kebersihan", "Cairan pembersih ruang"], ["Operasional Cabang", "Ongkos kurir antarcabang"]] as const;
  for (let d = first; d < 0; d++) {
    const day = w.day(d);
    for (const branch of [w.b1, w.b2]) {
      const b1 = branch === w.b1;
      if (day.endsWith("-02")) expense(d, "10:05", branch, "Sewa Tempat", b1 ? 9_500_000 : 7_800_000, "bank", `Sewa tempat bulan ${day.slice(5, 7)}/${day.slice(0, 4)}`);
      if (day.endsWith("-25")) expense(d, "10:30", branch, "Gaji Staf", b1 ? 18_500_000 : 13_200_000, "bank", `Gaji staf bulan ${day.slice(5, 7)}/${day.slice(0, 4)}`);
      if (b1 && day.endsWith("-05")) expense(d, "10:35", branch, "Iklan & Promosi", 2_400_000, "bank", "Iklan media sosial untuk semua cabang");
      if (day.endsWith("-10")) expense(d, "10:20", branch, "Listrik & Utilitas", (b1 ? 1_650_000 : 1_280_000) + r.int(0, 24) * 10_000, "bank", "Tagihan listrik, air dan internet");
      if ((d - first) % 7 === (b1 ? 2 : 4)) {
        const [name, text] = r.pick(smallThings);
        expense(d, "13:15", branch, name, r.int(6, 28) * 10_000, "petty_cash", text);
      }
    }
  }
  expense(-6, "11:30", w.b1, "Perlengkapan Klinik", 1_250_000, "unpaid", "Penggantian lampu periksa");

  // ── Purchasing and stock ── an order every week, received two days later, billed and paid a month later.
  const shelf = [["PRD-SUN-50", "PRD-WASH-G"], ["PRD-ACNE-GEL", "PRD-MOIST-C"], ["PRD-SERUM-C", "PRD-NIACIN"], ["PRD-RET-NIGHT", "PRD-SUN-50"]] as const;
  for (let week = 0; week < Math.floor(w.days / 7); week++) {
    const d = first + 3 + week * 7;
    if (d + 2 >= -2) break;
    const branch = week % 2 ? w.b2 : w.b1;
    const codes = shelf[week % shelf.length];
    const quantity = 8 + (week % 3) * 2;
    let po = "";
    let receipt = "";
    let invoice = "";
    const total = codes.reduce((s, c) => s + cost(c) * quantity, 0);
    t.plan(at(d, "10:30"), async () => {
      po = (await as(PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: w.supplier, branchId: branch, expectedDate: w.day(d + 2), note: "Restock rutin", lines: codes.map((c) => ({ itemId: w.stock.get(c)!, quantity: String(quantity), unitPrice: cost(c) })) }))).poId;
      await as(PUR, (db) => sendPurchaseOrder(db, key(), po));
    });
    t.plan(at(d + 2, "09:40"), async () => {
      const got = await as(PH, (db) => receiveGoods(db, key(), branch, { supplierId: w.supplier, poId: po, deliveryNote: `SJ-DEMO-${100 + week}`,
        lines: codes.map((c) => ({ itemId: w.stock.get(c)!, batchNo: `${c.slice(4, 7)}-W${week + 1}`, expiry: w.day(300 + week * 11), quantity: String(quantity), unitCost: cost(c) })) }), { branchId: branch });
      receipt = got.receiptId;
    });
    t.plan(at(d + 3, "14:10"), async () => {
      const ids = await as(PUR, async (db) => (await db.query<{ id: string; amount: string }>(`select id from supplier_receipts where source_kind = 'goods_receipt' and source_id = $1`, [receipt])).rows.map((x) => x.id));
      invoice = (await as(PUR, (db) => recordInvoice(db, key(), branch, { supplierId: w.supplier, number: `INV-DEMO-${100 + week}`, invoiceDate: w.day(d + 3), dueDate: w.day(d + 33), lines: ids.map((receiptId) => ({ receiptId })) }))).invoiceId;
    });
    if (d + 31 < 0 && week !== 1) // the second one was forgotten: a debt past its day
      t.plan(at(d + 31, "15:00"), async () => {
        await as(FIN, (db) => recordPayment(db, key(), branch, { supplierId: w.supplier, amount: total, method: "bank_transfer", paidOn: w.day(d + 31), reference: `TRF-SUP-${100 + week}`, allocations: [{ invoiceId: invoice }] }));
      });
  }
  t.plan(at(-9, "10:00"), async () => {
    const { poId } = await as(PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: second, branchId: w.b2, expectedDate: w.day(-5), note: "Kasa steril tambahan", lines: [{ itemId: w.stock.get("MAT-GAUZE")!, quantity: "200", unitPrice: cost("MAT-GAUZE") }] }));
    await as(PUR, (db) => sendPurchaseOrder(db, key(), poId));
    t.plan(at(-8, "09:10"), async () => {
      await as(PUR, (db) => cancelPurchaseOrder(db, key(), poId, "Stok di pusat ternyata masih cukup"));
    });
  });
  // Half of an order came: the rest is still expected.
  t.plan(at(-6, "10:00"), async () => {
    const { poId } = await as(PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: second, branchId: w.b1, expectedDate: w.day(3), note: "Gel dan kasa untuk ruang tindakan", lines: [{ itemId: w.stock.get("MAT-GEL")!, quantity: "3000", unitPrice: cost("MAT-GEL") }, { itemId: w.stock.get("MAT-GAUZE")!, quantity: "200", unitPrice: cost("MAT-GAUZE") }] }));
    await as(PUR, (db) => sendPurchaseOrder(db, key(), poId));
    t.plan(at(-3, "10:20"), async () => {
      await as(PH, (db) => receiveGoods(db, key(), w.b1, { supplierId: second, poId, deliveryNote: "SJ-DEMO-201", lines: [{ itemId: w.stock.get("MAT-GEL")!, batchNo: "GEL-W8", expiry: w.day(360), quantity: "1500", unitCost: cost("MAT-GEL") }] }), { branchId: w.b1 });
    });
  });
  // A large order waits for the owner, a small one is still being written.
  t.plan(at(-1, "11:20"), async () => {
    const { poId } = await as(PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: w.supplier, branchId: w.b1, expectedDate: w.day(7), note: "Persediaan bahan injeksi triwulan depan", lines: [{ itemId: w.stock.get("MAT-HA")!, quantity: "40", unitPrice: cost("MAT-HA") }] }));
    await as(PUR, (db) => requestPurchaseOrderApproval(db, key(), poId, "Stok bahan injeksi untuk tiga bulan"));
    await as(PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: w.supplier, branchId: w.b2, expectedDate: w.day(6), note: "Menunggu harga terbaru", lines: [{ itemId: w.stock.get("PRD-TONER-P")!, quantity: "12", unitPrice: cost("PRD-TONER-P") }] }));
  });
  // From Kemang to Menteng: six were sent, five arrived.
  t.plan(at(-5, "15:20"), async () => {
    const batchId = (await w.owner.query<{ id: string }>(`select b.id from stock_batches b join batch_holdings h on h.batch_id = b.id where b.item_id = $1 and b.branch_id = $2 and h.depot_id = $3 and h.quantity >= 6 order by b.expiry limit 1`, [w.stock.get("PRD-NIACIN"), w.b1, w.mainDepot[w.b1]])).rows[0].id;
    const { transferId } = await as(PH, (db) => sendToBranch(db, key(), { fromDepotId: w.mainDepot[w.b1], toBranchId: w.b2, lines: [{ batchId, quantity: "6" }] }), { branchId: w.b1 });
    t.plan(at(-4, "10:10"), async () => {
      const line = (await as(PH, (db) => getTransfer(db, transferId), { branchId: w.b2 })).lines[0].id;
      await as(PH, (db) => receiveChecked(db, key(), transferId, { depotId: null, checked: true, reason: "Satu botol tidak ada di dalam kotak", photo: { name: "kotak-datang.png", content: w.signature }, lines: [{ lineId: line, good: "5", damaged: "0" }] }), { branchId: w.b2 });
    });
  });
  // One bottle too few of a product of high value: the count waits for a decision.
  t.plan(at(-2, "16:30"), async () => {
    const { countId } = await as(PH, (db) => startCount(db, key(), false, [w.stock.get("PRD-RET-NIGHT")!]), { branchId: w.b2 });
    const { lines } = await as(PH, (db) => getCount(db, countId), { branchId: w.b2 });
    for (const [i, l] of lines.entries()) {
      await as(PH, (db) => recordCount(db, key(), countId, l.id, String(l.system_qty! - (i === 0 ? 1 : 0))), { branchId: w.b2 });
      if (i === 0) await as(PH, (db) => noteCountLine(db, key(), countId, l.id, "Satu pot tidak ditemukan di rak"), { branchId: w.b2 });
    }
    await as(PH, (db) => submitCount(db, key(), countId, "Opname produk bernilai tinggi"), { branchId: w.b2 });
  });

  // Every week the shelves are counted; what the pharmacist finds is what the book says.
  for (let d = first + 6; d < -2; d += 7)
    for (const branch of [w.b1, w.b2])
      t.plan(at(d, "20:05"), async () => {
        const o = { branchId: branch };
        const due = (await as(PH, (db) => countDue(db, branch), o)).items.map((x) => x.item_id);
        if (!due.length) return;
        const { countId } = await as(PH, (db) => startCount(db, key(), false, due), o);
        for (const l of (await as(PH, (db) => getCount(db, countId), o)).lines) await as(PH, (db) => recordCount(db, key(), countId, l.id, String(l.system_qty!)), o);
        await as(PH, (db) => submitCount(db, key(), countId, "Hitung rutin mingguan"), o);
      });
  // Two jars came damaged: back to the supplier, who sent a credit note.
  t.plan(at(-13, "11:15"), async () => {
    const got = (await as(PUR, (db) => returnableBatches(db, w.supplier, w.b1))).flatMap((x) => x.depots.filter((y) => y.depot_id === w.mainDepot[w.b1] && y.sealed >= 2).map(() => x)).sort((x, y) => (x.batch_no < y.batch_no ? 1 : -1))[0];
    if (!got) throw new Error("demo seed: nothing to send back to the supplier");
    const { returnId } = await as(PUR, (db) => returnToSupplier(db, key(), w.b1, { supplierId: w.supplier, batchId: got.batch_id, quantity: "2", reason: "damaged", note: "Tutup pecah saat datang", depotId: w.mainDepot[w.b1] }));
    const value = (await as(FIN, (db) => listReturns(db, w.b1))).find((x) => x.id === returnId)!.value!;
    await as(FIN, (db) => recordCreditNote(db, key(), w.b1, { supplierId: w.supplier, number: "NK-DEMO-01", amount: value, issuedOn: w.day(-13), returnId }));
  });
  // A small lot ran out of date: destroyed with a witness. And a tester taken from the shelf.
  t.plan(at(first, "16:20"), async () => {
    const o = { branchId: w.b1 };
    const item = w.stock.get("PRD-LIP-BALM")!;
    const { batchId } = await as(PH, (db) => receiveCosted(db, key(), w.b1, { itemId: item, batchNo: "LIP-LAMA", expiry: w.day(-9), quantity: "3", reason: "stok_awal", unitCost: cost("PRD-LIP-BALM") }), o);
    t.plan(at(-8, "15:10"), async () => {
      const got = await as(PH, (db) => disposeBatch(db, key(), { batchId, quantity: "3", witnessId: w.teams[0].nurse.staffId, reason: "Lewat tanggal kedaluwarsa" }), o);
      await as(PH, (db) => saveDisposalPapers(db, key(), got.id, { packagingDestroyed: true, handlerName: "PT Pengelola Limbah Sintetis", handoverNo: "BA-DEMO-01" }), o);
    });
  });
  for (const [d, code] of [[-19, "PRD-LIP-BALM"], [-7, "PRD-TONER-P"], [-2, "PRD-SUN-50"]] as const)
    t.plan(at(d, "09:35"), async () => {
      const b = (await w.owner.query<{ id: string }>(`select b.id from stock_batches b join batch_holdings h on h.batch_id = b.id where b.item_id = $1 and h.depot_id = $2 and h.quantity >= 1 and b.expiry > $3 order by b.expiry limit 1`, [w.stock.get(code), w.mainDepot[w.b1], w.day(0)])).rows[0].id;
      await as(PH, (db) => takeSample(db, key(), { batchId: b, depotId: w.mainDepot[w.b1], quantity: "1", usedBy: w.teams[0].bc.staffId, note: "Tester meja konsultasi" }), { branchId: w.b1 });
    });

  // ── Money by card and QRIS ── the bank pays out twice a week what was taken up to the day before, less its fee.
  for (let d = first + 2; d < 0; d++) {
    if (![1, 4].includes(new Date(`${w.day(d)}T00:00:00Z`).getUTCDay())) continue;
    t.plan(at(d, "07:30"), async () => {
      for (const branch of [w.b1, w.b2])
        for (const method of ["edc", "qris_manual"] as const) {
          const gross = steps.cards.get(`${branch}:${method}`) ?? 0;
          if (!gross) continue;
          steps.cards.set(`${branch}:${method}`, 0);
          const fee = Math.round(gross * (method === "edc" ? 0.01 : 0.007));
          await as(FIN, (db) => recordGatewaySettlement(db, key(), { branchId: branch, method, settledOn: w.day(d), gross, received: gross - fee, reference: `CAIR-${method === "edc" ? "EDC" : "QRIS"}-${branch === w.b1 ? "KMG" : "MNT"}-${w.day(d)}` }));
        }
    });
  }

  // ── Commission ── the month before is decided and paid, the last whole month waits for the owner.
  const monthStarts: number[] = [];
  for (let d = first + 7; d <= 0; d++) if (w.day(d).endsWith("-01")) monthStarts.push(d);
  monthStarts.forEach((d, i) => {
    t.plan(at(d, "00:05"), async () => {
      await drainOutbox(w.pool);
      const { batchId } = await as(FIN, (db) => openBatch(db, key(), w.day(d - 1).slice(0, 7)));
      await as(FIN, (db) => submitBatch(db, key(), batchId));
      if (i === monthStarts.length - 1) return;
      t.plan(at(d + 4, "14:00"), async () => {
        await decide("commission_batch");
        await as(FIN, (db) => markBatchPaid(db, key(), batchId, "transfer"));
      });
    });
  });
  const decide = async (type: string, branch?: string) => {
    const id = await as(OWN, (db) => one(db, `select id from approvals where type = $1 and state = 'pending' and ($2::uuid is null or branch_id = $2) order by requested_at desc limit 1`, [type, branch ?? null]));
    if (!id) throw new Error(`demo seed: no ${type} to decide`);
    await as(OWN, (db) => decideApproval(db, id, true, "Sudah diperiksa"));
  };

  // ── Leads ──
  const REPLY = [6, 9, 12, 55]; // minutes until central CS answers; one in four waits too long
  const lead = (d: number, source: LeadSource, name: string, no: number, end: { to: "new" | "contacted" } | { to: "lost"; reason: LostReason }, branch = w.b1) =>
    t.plan(at(d, "11:05") + no * 60_000, async () => {
      const { leadId } = await as(CS, (db) => createLead(db, key(), { source, branchId: branch, contactName: name, contactPhone: `+62811000070${String(no).padStart(2, "0")}`, ...(source === "instagram" && campaign ? { campaignId: campaign } : {}) }));
      out.leads++;
      if (end.to === "new") return;
      t.plan(at(d, "11:05") + (no + REPLY[no % 4]) * 60_000, async () => {
        await as(CS, (db) => setLeadStage(db, key(), leadId, { to: "contacted" }));
        if (end.to === "lost") t.plan(at(d + 1, "15:00") + no * 60_000, async () => void (await as(CS, (db) => setLeadStage(db, key(), leadId, end))));
      });
    });
  let campaign = "";
  t.plan(at(first, "10:00"), async () => {
    campaign = (await as(MKT, (db) => saveCampaign(db, key(), { name: "Kulit Sehat Akhir Tahun", code: "kulit-sehat", channel: "instagram" }))).campaignId;
    await as(MKT, (db) => saveSegment(db, key(), { name: "Lama tidak datang", rules: { no_visit_within_days: 30 } }));
    await as(MKT, (db) => saveCampaign(db, key(), { name: "Sapaan Pasien Lama", code: "sapaan-lama", channel: "whatsapp" })); // a draft: nothing is sent
  });
  lead(first + 9, "instagram", "Calon Pasien Tiwi", 11, { to: "lost", reason: "harga" });
  lead(first + 20, "tiktok", "Calon Pasien Gina", 12, { to: "lost", reason: "tidak_merespons" }, w.b2);
  lead(-17, "phone", "Calon Pasien Irma", 13, { to: "lost", reason: "lokasi" });
  lead(-4, "instagram", "Calon Pasien Sinta", 1, { to: "contacted" });
  lead(-3, "whatsapp", "Calon Pasien Melati", 2, { to: "contacted" });
  lead(-2, "referral", "Calon Pasien Dian", 5, { to: "contacted" }, w.b2);
  lead(-1, "tiktok", "Calon Pasien Ririn", 3, { to: "new" });
  // Three people who came through a message: booked, arrived and paid. Their first visit is one of the planned ones.
  for (const [i, x] of w.guests.entries())
    t.plan(at(x.day - x.bookedBefore, "12:55"), async () => {
      const patientId = await w.patient(x.patient);
      const { leadId } = await as(CS, (db) => createLead(db, key(), { source: (["instagram", "website", "referral"] as const)[i % 3], branchId: x.branch, patientId, ...(i % 3 === 0 && campaign ? { campaignId: campaign } : {}) }));
      out.leads++;
      await as(CS, (db) => setLeadStage(db, key(), leadId, { to: "contacted" }));
      t.plan(at(x.day - x.bookedBefore, "18:30"), async () => void (await as(CS, (db) => setLeadStage(db, key(), leadId, { to: "booked" }))));
      t.plan(at(x.day, "20:45"), async () => {
        await as(CS, (db) => setLeadStage(db, key(), leadId, { to: "arrived" }));
        await as(CS, (db) => setLeadStage(db, key(), leadId, { to: "converted" }));
      });
    });

  // ── Messages ── stored through the signed webhook of the mock provider; nothing leaves this computer.
  const wa = { wabaId: "100000000000002", phoneNumberId: "610000000001" };
  t.plan(at(-20, "10:15"), async () => {
    const graph = mockWabaGraphPort();
    const { wabaId } = await as(OWN, (db) => startWabaSignup(db, key(), { onboardingChannel: "cloud_api" }));
    await as(OWN, (db) => completeWabaSignup(db, wabaId, "code-verified", { port: graph }));
    await as(OWN, (db) => addWaNumber(db, key(), wabaId, { branchId: w.b1, phoneNumber: "+6281100001001", phoneNumberId: wa.phoneNumberId }, { port: graph }));
    await as(OWN, (db) => addWaNumber(db, key(), wabaId, { branchId: w.b2, phoneNumber: "+6281100001002", phoneNumberId: "610000000002" }, { port: graph }));
    await as(OWN, (db) => syncTemplates(db, { port: mockInboxPort() }));
    for (const [title, body] of QUICK_REPLIES) await as(OWN, (db) => saveQuickReply(db, key(), { branchId: null, title, body, active: true }));
    // The promo prepared for the campaign stays a plan: sending is locked until the legal papers are there.
  });
  let no = 0;
  const deliver = async (body: unknown) => {
    const raw = JSON.stringify(body);
    const a = await receiveMetaWebhook(w.pool, raw, signMeta(mockMetaAppSecret()!, raw));
    if (a.status !== 200) throw new Error(`demo seed message refused: ${a.status} ${a.outcomes.join()}`);
  };
  const wamid = () => `wamid.DEMO${String(++no).padStart(6, "0")}`;
  const conversations = async (now: number) => {
    // oldest first, so that the clock only goes forward: the times are the ones the provider reports
    for (const [i, c] of [...CONVERSATIONS.entries()].sort((a, b) => b[1].ago - a[1].ago)) {
      const from = `62811000060${String(i + 1).padStart(2, "0")}`;
      const sent = Math.floor(now / 1000) - c.ago * 60;
      await deliver(inboundText(wa, { id: wamid(), from, name: c.name, text: c.text, at: sent }));
      if (c.state === "open" && i > 0) continue;
      const row = (await as(CS, (db) => inboxList(db))).conversations.find((x) => x.contact_wa_id === from)!;
      if (i === 0) await as(CS, (db) => addNote(db, key(), row.id, "Minta dihubungi setelah jam 16.00."));
      if (c.state === "open") continue;
      if (c.state === "closed") await as(CS, (db) => updateConversation(db, row.id, { action: "close" }));
      else await sendInboxMessage((fn) => as(CS, fn), key(), row.id, { kind: "text", body: "Baik Kak, kami bantu. Tim kami menjelaskan langkahnya di sini ya." }, { port: mockInboxPort() });
    }
  };

  // Halaman Pasien (VF-3): three patients with a coming appointment opened their page last evening. One answers the health questions and says she comes, one asks
  // for another time, one asks a question; both requests wait at the desk. The plan names them (w.page): never one whose appointment the desk confirms, cancels or moves today.
  t.plan(at(-1, "18:40"), async () => {
    const ids: string[] = [];
    for (const i of w.page) ids.push(await w.patient(i));
    const coming = (await w.owner.query<{ id: string; patient_id: string; female: boolean }>(
      `select * from (select distinct on (a.patient_id) a.id, a.patient_id, p.sex = 'female' as female from appointments a join patients p on p.id = a.patient_id
        where a.branch_id = $1 and a.patient_id = any($2::uuid[]) and a.state = 'booked' and a.starts_at > now() + interval '10 hours' order by a.patient_id, a.starts_at) x
        order by array_position($2::uuid[], x.patient_id) limit 3`, [w.b1, ids])).rows;
    if (!coming.length) throw new Error("demo seed: no patient with an appointment for the patient page");
    for (const [i, x] of coming.entries()) {
      const link = await as(CS, (db) => makePageLink(db, key(), x.patient_id));
      if (!link.shown) throw new Error("demo patient page: no link for this patient");
      const token = link.path.split("/").at(-1)!, seen = await verifyAftercareOtp(w.pool, token, link.code);
      if (!seen.ok) throw new Error(`demo patient page: ${seen.reason}`);
      const who = { token, session: seen.sessionToken };
      if (i === 0) {
        await sendAnswers(w.pool, who, key(), { allergy: "Alergi amoksisilin, pernah gatal-gatal", medication: "Tidak", ...(x.female ? { pregnancy: "Tidak" } : {}), skincare: "Krim malam dengan retinol" });
        await confirmVisit(w.pool, who, x.id);
      } else if (i === 1) await askClinic(w.pool, who, key(), { kind: "pindah", appointment_id: x.id, wish_on: w.day(6), wish_part: "sore", note: "Ada rapat di jam itu, bisa sore?" });
      else await askClinic(w.pool, who, key(), { kind: "tanya", note: "Apakah perlu lepas lensa kontak sebelum datang?" });
    }
  });

  // Cek Kondisi Online (VF-4): the owner opened it; three patients who were examined here write between visits. The first is answered and signed, the second has a sign
  // of danger and was phoned once without an answer, the third waits for the doctor.
  t.plan(at(-4, "09:05"), () => as(OWN, async (db) => void (await changeSetting(db, { key: "SET-51", value: { aktif: true, jam: 24 }, branchId: null, reason: "Dokter siap menjawab setiap hari" }))));
  const face = (n: number) => asset(`klinis/${["ilma", "novi", "joko"][n]}-2-depan-kecil.webp`);
  const CHECKS = [
    { d: -3, hhmm: "19:20", red: [] as string[], keluhan: "Pipi masih agak kering dan sedikit mengelupas", sejak: "Tiga hari ini", rasa: "membaik" as const, produk: "Pelembap dan tabir surya" },
    { d: -1, hhmm: "20:40", red: ["bengkak"], keluhan: "Kelopak mata kanan bengkak sejak bangun tidur", sejak: "Hari ini", rasa: "memburuk" as const, produk: "Krim malam baru" },
    { d: -1, hhmm: "21:05", red: [] as string[], keluhan: "Muncul bruntusan kecil di dahi", sejak: "Sejak minggu lalu", rasa: "sama" as const, produk: "Sabun muka dan serum vitamin C" },
  ];
  const wrote = new Set<string>();
  for (const [i, c] of CHECKS.entries())
    t.plan(at(c.d, c.hhmm), async () => {
      const seen = (await w.owner.query<{ id: string }>(
        `select p.id from patients p join examinations e on e.patient_id = p.id and e.branch_id = $1 and e.signed_at is not null join contact_points c on c.patient_id = p.id and c.kind = 'phone' and c.is_primary
          where p.birth_date < current_date - interval '20 years' and p.id <> all($2::uuid[]) and p.sex = 'female' group by p.id order by max(e.created_at) desc limit 6`, [w.b1, [...wrote]])).rows;
      for (const x of seen) {
        const link = await as(CS, (db) => makePageLink(db, key(), x.id));
        if (!link.shown) continue;
        const token = link.path.split("/").at(-1)!, opened = await verifyAftercareOtp(w.pool, token, link.code);
        if (!opened.ok) throw new Error(`demo online check: ${opened.reason}`);
        wrote.add(x.id);
        await sendCheck(w.pool, { token, session: opened.sessionToken }, key(), { keluhan: c.keluhan, sejak: c.sejak, rasa: c.rasa, produk: c.produk, setuju: "ya" }, c.red, [face(i === 1 ? 1 : 0)]);
        const id = (await one(w.owner as unknown as pg.ClientBase, `select id from online_checks where patient_id = $1 order by created_at desc limit 1`, [x.id]))!;
        const o = { branchId: w.b1 };
        if (i === 0) t.plan(at(-2, "08:40"), async () => {
          const doc = w.teams[0].doc, s = await w.stepUp(doc);
          await as(doc, (db) => answerCheck(db, key(), id, 0, { outcome: "ubah", reply: "Kulit Anda sedang memperbaiki diri, ini wajar. Hentikan dulu eksfoliasi selama satu minggu.", routine: "Pagi: pelembap dan tabir surya. Malam: pembersih lembut dan pelembap saja." }, s.stepUp), { ...o, session: s.binding });
        });
        if (i === 1) await as(w.teams[0].nurse, (db) => recordCheckCall(db, key(), id, false, "Tidak diangkat, dicoba lagi 10 menit lagi"), o);
        return;
      }
      throw new Error("demo online check: no patient of this branch can open her page");
    });

  // Diajak oleh (VF-5): two new patients say who brought them and agree that she is told; the first thank-you was given, the second waits in Tindak Lanjut.
  for (const [i, g] of w.guests.slice(0, 2).entries()) {
    t.plan(at(g.day - g.bookedBefore, "19:10"), async () => {
      const friend = await w.patient(g.patient);
      const inviter = await one(w.owner as unknown as pg.ClientBase, `select p.id from patients p where p.id <> $1 and p.birth_date < current_date - interval '20 years'
        and exists (select 1 from invoices v where v.patient_id = p.id and v.state = 'issued') and not exists (select 1 from patient_referrals r where p.id in (r.inviter_id, r.patient_id)) order by p.created_at offset $2 limit 1`, [friend, i]);
      if (inviter) await as(MGR, (db) => recordReferral(db, key(), { patientId: friend }, { inviterId: inviter, mayKnow: true }), { branchId: w.b1 });
    });
    if (i === 0) t.plan(at(Math.min(g.day + 1, -1), "10:20"), async () => {
      const task = (await as(OWN, (db) => followupList(db, "open", "all", "referral_thanks"))).followups[0];
      if (task?.source_id) await as(OWN, (db) => thankReferral(db, key(), task.source_id!));
    });
  }

  // ── Complaints and safety ──
  const complaint = (d: number, hhmm: string, branchId: string, treatment: string, f: { kind: "klinis" | "layanan"; summary: string; triage?: "kuning" | "hijau"; category?: "waktu_tunggu" | "tagihan"; done?: string; follow?: string }) => {
    const i = visitor(d, branchId, treatment);
    t.plan(at(d, hhmm), async () => {
      const patientId = await w.patient(i);
      const by = f.kind === "klinis" ? w.teams[0].nurse : CS;
      const { taskId } = await as(by, (db) => flagComplaint(db, key(), { patientId, kind: f.kind, source: "staff_flag", summary: f.summary, ...(f.triage ? { triage: f.triage } : {}), ...(f.category ? { category: f.category } : {}), ...(by === CS ? { branchId } : {}) }), { branchId });
      out.complaints++;
      // Followed until the patient is content (VF-2): what it is about, one call, and a day to call again.
      if (f.follow)
        t.plan(at(d + 1, "10:10"), async () => {
          const doc = w.teams[0].doc;
          await as(doc, (db) => takeComplaint(db, key(), taskId), { branchId });
          const about = (await as(doc, (db) => followedComplaint(db, taskId), { branchId })).options[0];
          if (about) await as(doc, (db) => setComplaintSubject(db, key(), taskId, about.kind, about.id), { branchId });
          await as(doc, (db) => addComplaintContact(db, key(), taskId, { channel: "telepon", reached: true, better: "belum", note: f.follow, nextOn: w.day(0) }), { branchId });
        });
      if (!f.done) return;
      const handler = f.kind === "klinis" ? w.teams[0].doc : MGR;
      t.plan(at(d + 1, "09:20"), async () => void (await as(handler, (db) => takeComplaint(db, key(), taskId), { branchId })));
      t.plan(at(d + 1, "11:00"), async () => void (await as(handler, (db) => noteComplaint(db, key(), taskId, "Pasien sudah dihubungi dan menerima penjelasan"), { branchId })));
      t.plan(at(d + 2, "10:00"), async () => void (await as(handler, (db) => resolveComplaint(db, key(), taskId, f.kind === "klinis" ? "edukasi" : "penjelasan", f.done!), { branchId })));
    });
  };
  complaint(-31, "13:00", w.b1, "", { kind: "klinis", triage: "hijau", summary: "Kulit terasa kering dua hari setelah perawatan", done: "Diberi penjelasan memakai pelembap; keluhan hilang" });
  complaint(-15, "16:00", w.b1, "", { kind: "layanan", category: "waktu_tunggu", summary: "Menunggu 40 menit dari jam janji", done: "Permintaan maaf disampaikan; jadwal hari Sabtu diatur ulang" });
  complaint(-2, "10:30", w.b1, "SVC-LASER", { kind: "klinis", triage: "kuning", summary: "Kemerahan ringan setelah laser; dijadwalkan evaluasi dokter", follow: "Masih kemerahan di pipi, tidak nyeri. Diminta memakai pelembap dan tabir surya" });
  complaint(-1, "17:10", w.b2, "", { kind: "layanan", category: "tagihan", summary: "Pasien meminta penjelasan rincian tagihan" });
  t.plan(at(-12, "13:40"), async () => {
    const { incidentId } = await as(w.teams[0].nurse, (db) => reportIncident(db, key(), w.b1, { classification: "knc", occurredAt: new Date(Date.now() - 20 * 60_000).toISOString(), summary: "Label botol toner hampir tertukar sebelum verifikasi ganda", immediateResponse: "Verifikasi ulang dilakukan sebelum tindakan, tidak mengenai pasien" }), { branchId: w.b1 });
    out.incidents++;
    t.plan(at(-11, "09:30"), async () => void (await as(FH, (db) => handleIncident(db, key(), incidentId, { step: "take" }), { branchId: w.b1 })));
  });
  const stored = new Map<string, string[]>();
  for (let d = first; d < 0; d += 7) {
    const cycle = Math.floor((d - first) / 7) + 1;
    for (const branch of [w.b1, w.b2])
      t.plan(at(d + 1, "08:20"), async () => {
        const nurse = branch === w.b1 ? w.teams[0].nurse : w.teams[1].nurse;
        const o = { branchId: branch };
        await as(nurse, (db) => recordEntry(db, key(), branch, { kind: "sterilization", performedOn: w.day(d + 1), method: "autoclave", items: "Set ekstraktor komedo dan pinset (12 set)", passed: true, cycleNo: `AUT-${branch === w.b1 ? "K" : "M"}-${String(cycle).padStart(2, "0")}`, roomId: w.rooms[branch].treat[0] }), o);
        // Sharps are kept frozen for a week and then handed over (at room temperature the limit is two days).
        const kept = stored.get(branch) ?? [];
        if (kept.length) await as(nurse, (db) => recordEntry(db, key(), branch, { kind: "b3_waste", performedOn: w.day(d + 1), wasteCategory: "sharps", quantityGrams: 300 + (cycle - 1) * 20, handlerName: "PT Pengelola Limbah Sintetis", handoverRef: `MNF-${branch === w.b1 ? "K" : "M"}-${cycle}`, closes: kept }), o);
        const { entryId } = await as(nurse, (db) => recordEntry(db, key(), branch, { kind: "waste_stored", performedOn: w.day(d + 1), wasteCategory: "sharps", quantityGrams: 300 + cycle * 20, storage: "frozen" }), o);
        stored.set(branch, [entryId]);
        if (cycle % 4 === 1) await as(nurse, (db) => recordEntry(db, key(), branch, { kind: "emergency_kit", event: "check", performedOn: w.day(d + 1), complete: true, sealed: true, nearestExpiry: w.day(95) }), o);
      });
  }

  t.plan(at(-32, "09:15"), async () => void (await as(MGR, (db) => recordEntry(db, key(), w.b1, { kind: "maintenance", performedOn: w.day(-32), deviceId: w.laser, result: "ok", performerName: "Teknisi Medika Sintetis", note: "Pembersihan lensa dan uji daya" }), { branchId: w.b1 })));
  // The fridge of the pharmacy, read twice a day in the last two weeks; one evening it was too warm.
  for (const branch of [w.b1, w.b2]) {
    const o = { branchId: branch };
    let place = "";
    t.plan(at(-15, "16:00"), async () => {
      place = (await as(PH, (db) => setPlace(db, key(), branch, { name: "Kulkas obat", kind: "fridge", low: 20, high: 80 }), o)).placeId;
      await as(PH, (db) => setKitList(db, key(), branch, { place: "Lemari ruang konsultasi", contents: "Epinefrin, antihistamin, kortikosteroid, cairan infus, masker oksigen" }), o);
    });
    for (let d = -14; d < 0; d++)
      for (const slot of ["morning", "evening"] as const)
        t.plan(at(d, slot === "morning" ? "08:10" : "19:40"), async () => {
          const warm = d === -6 && slot === "evening" && branch === w.b2;
          const now = warm ? 86 : r.int(36, 56);
          await as(PH, (db) => recordEntry(db, key(), branch, { kind: "temperature", performedOn: w.day(d), placeId: place, slot, low: now - r.int(2, 8), high: now + r.int(2, 6), now, ...(warm ? { note: "Pintu tidak tertutup rapat; suhu normal kembali dalam 15 menit" } : {}) }), o);
        });
  }

  // ── Papers, people, packages ──
  t.plan(at(first + 2, "15:30"), async () => {
    for (const branch of [w.b1, w.b2]) {
      const b1 = branch === w.b1;
      await as(AP, (db) => recordPaper(db, key(), branch, { kind: "sertifikat_standar", number: `SS-${b1 ? "KMG" : "MNT"}-2025`, issuer: "Dinas Kesehatan DKI Jakarta", documentDate: "2025-01-15", validUntil: w.day(b1 ? 26 : 700), ...file("Sertifikat Standar") }));
      await as(AP, (db) => recordPaper(db, key(), branch, { kind: "kontrak_limbah", number: `KL-${b1 ? "KMG" : "MNT"}-2025`, issuer: "PT Pengelola Limbah Sintetis", documentDate: "2025-03-01", validUntil: w.day(b1 ? 210 : 12), ...file("Kontrak Limbah") }));
    }
  });
  t.plan(at(first + 2, "16:10"), async () => {
    for (const [k, branch] of [w.b1, w.b2].entries()) {
      const { doc, nurse, therapist } = w.teams[k];
      for (const [n, [staff, category]] of ([[nurse, "peeling_chemical"], [nurse, "facial"], [therapist, "facial"]] as const).entries())
        await as(FH, (db) => recordDelegation(db, key(), branch, { staffId: staff.staffId, category, doctorId: doc.staffId, validFrom: w.day(first), validUntil: w.day(k ? Math.min(300, first + 360) : 24), paperRef: `SP-${k ? "MNT" : "KMG"}-0${n + 1}` }), { branchId: branch });
      await as(OWN, (db) => recordCompetence(db, key(), doc.staffId, { number: `KOMP-DEMO-0${k + 1}`, issuer: "Kolegium Sintetis", expiresOn: w.day(k ? 45 : 620) }));
    }
    await as(OWN, (db) => saveProcessor(db, key(), null, { name: "PT Awan Sintetis", service: "Penyimpanan data aplikasi", data_categories: "Data pasien dan rekam medis", location: "Jakarta, Indonesia", role: "processor", cross_border: false, agreement_ref: "PKS-DEMO-01" }));
  });
  t.plan(at(-9, "14:30"), async () => void (await as(MGR, (db) => addClosure(db, w.b2, { date: w.day(20), reason: "Pelatihan tim dan pemeliharaan ruang" }), { branchId: w.b2 })));
  // A patient asked for a copy of the record, another wants the address corrected.
  const [copying, correcting] = [visitor(-6, w.b1), visitor(-6, w.b1)];
  t.plan(at(-6, "11:20"), async () => {
    const copied = await w.patient(copying);
    await as(RO, (db) => requestRecordCopy(db, key(), copied, "Diminta pasien untuk kontrol di klinik lain"), { branchId: w.b1 });
    const asked = await w.patient(correcting);
    const { id } = await as(OWN, (db) => logDsr(db, key(), { patientId: asked, requester: "patient", right: "correction", channel: "in_person", receivedAt: new Date(Date.now() - 30 * 60_000), correctionScope: "demographic" }));
    await as(OWN, (db) => verifyDsrIdentity(db, id, "ktp_in_person"));
  });
  t.plan(at(-3, "16:00"), async () => {
    await as(OWN, (db) => invite(db, { email: "calon.terapis@klinik-estetika.test", name: "Mira Agustin", roles: ["therapist"], branchIds: [w.b1], phone: "+6281100007001", days: 14 }));
    // Numbers for the WhatsApp link on their records, and a certificate with its paper that waits for the responsible doctor.
    const team = w.teams.flatMap((x) => [x.doc, x.nurse, x.therapist, x.bc]);
    for (const [i, id] of [...new Set(team.map((p) => p.staffId))].entries()) await as(OWN, (db) => setStaffPhone(db, id, `+62811000071${String(i).padStart(2, "0")}`));
    await as(OWN, async (db) => {
      const { credentialId } = await recordCredential(db, "demo-berkas-izin", w.teams[0].therapist.staffId, { kind: "sertifikat", number: "SERT-DEMO-2026", issuer: "Lembaga Sertifikasi Sintetis", profession: "terapis", validFrom: w.day(-10), expiresOn: w.day(720) });
      await addCredentialFile(db, "demo-berkas-izin", credentialId, { fileName: "sertifikat-terapis.pdf", content: w.pdf("Sertifikat Kompetensi Terapis") });
    });
    await as(MGR, (db) => addLeave(db, { branchId: w.b2, staffId: w.teams[1].therapist.staffId, kind: "leave", from: w.day(11), to: w.day(12), reason: "Cuti keluarga" }), { branchId: w.b2 });
  });
  // The therapist cannot come in tomorrow: the front office closed her day, her patients wait on Janji Terdampak (FF-2).
  t.plan(at(-1, "18:40"), async () => void (await as(MGR, (db) => startOutage(db, key(), { branchId: w.b1, kind: "staff", resourceId: w.teams[0].therapist.staffId, from: `${w.day(1)} 08:00`, until: null, note: null }), { branchId: w.b1 })));
  // A new price with a longer list of contraindications waits for the responsible doctor; until then the old version stays in use.
  t.plan(at(-2, "14:20"), async () => {
    await w.newPrice();
  });
  t.plan(at(-10, "11:45"), async () => {
    const id = [...steps.bought].find(([k]) => !k.endsWith(":peel"))?.[1];
    if (id) await as(OWN, (db) => extendPackage(db, key(), id, { kind: "medical", days: 14, doctorStaffId: w.teams[0].doc.staffId, reason: "Pasien dalam masa pemulihan atas saran dokter" }));
  });

  // ── Every night ──
  for (let d = first; d < 0; d++) {
    const scan = (d - first) % 4 === 0 || d >= -2;
    // New tables without statistics give the planner bad plans: a payment took 0.3 s instead of 0.01 s, the seed four minutes instead of
    // one. The fence of the seed locks two tables of one row each: they are skipped.
    if ((d - first) % 7 === 2) t.plan(at(d, "23:30"), async () => void (await w.owner.query("analyze (skip_locked)")));
    if ((d - first) % 7 === 6 || d === -1) t.plan(at(d, "23:10"), async () => void (await drainOutbox(w.pool)));
    if (!scan) continue;
    t.plan(at(d, "05:30"), () => dailyScans(w.pool, w.day(d)));
    // Everyone clears the bell from time to time; what is younger than two days is still new.
    if ((d - first) % 8 === 0 || d === -1)
      t.plan(at(d, "19:20"), async () => {
        for (const who of [OWN, FIN, MKT, PUR, AP])
          await as(who, async (db) => {
            for (const n of await notificationList(db, { open: true, limit: 200 })) if (n.createdAt.getTime() < Date.now() - 2 * 86_400_000) await ack(db, n.id);
          });
      });
    // Central CS works the list, all but the newest; the nurse makes the calls after a laser treatment.
    t.plan(at(d, "10:45"), async () => {
      const open = (await as(CS, (db) => followupList(db, "open"))).followups.filter((x) => x.due_on < w.day(d >= -2 ? -6 : d));
      for (const x of open) await as(CS, (db) => updateFollowup(db, key(), x.id, { action: "done", outcome: r.pick(["dihubungi", "dihubungi", "jadwal_dibuat", "tidak_merespons", "tidak_tertarik"] as const) }));
      for (const branch of [w.b1, w.b2]) {
        const nurse = branch === w.b1 ? w.teams[0].nurse : w.teams[1].nurse;
        const calls = (await as(nurse, (db) => followUpCalls(db, "due"), { branchId: branch })).calls.filter((x) => x.state === "open" && x.due_on < w.day(d >= -2 ? -3 : d));
        for (const c of calls) await as(nurse, (db) => recordCall(db, key(), c.id, { result: "reached", answers: noComplaint, note: "Tidak ada keluhan" }), { branchId: branch });
      }
    });
  }
  const expenseToday = async (branch: string, amount: number, description: string) => {
    await as(MGR, (db) => recordExpense(db, key(), branch, { categoryId: category.get("Konsumsi Staf")!, businessDate: w.day(0), amount, funding: "petty_cash", description, receipt: file(`Nota ${description}`) }), { branchId: branch });
    out.expenses++;
  };
  const leadToday = async () => {
    await as(CS, (db) => createLead(db, key(), { source: "website", branchId: w.b1, contactName: "Calon Pasien Ratna", contactPhone: "+6281100007004" }));
    out.leads++;
  };
  return { out, decide, expenseToday, leadToday, conversations, openVial: () => as(PH, (db) => openVial(db, key(), toxin), { branchId: w.b1 }) };
}
