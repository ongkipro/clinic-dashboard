// The money side of the demo clinics that the eight weeks do not hold: promo forms, Program Member, Operan Shift, Pertanyaan Komisi. Called by fill.ts under the
// same rules: the application's own writers, each as the person who does it, and only what is not there yet.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { addShiftNote } from "../../src/modules/cashier/shifts/recap.ts";
import { postManual, reverseManual } from "../../src/modules/accounting/ledger/ledger.ts";
import { answerQuestion, askQuestion, myTreatments } from "../../src/modules/commission/commission.ts";
import { createLevel, joinMember, memberLevels } from "../../src/modules/promo/members.ts";
import { addMachine, chooseMachines, paymentMachines } from "../../src/modules/cashier/machines/machines.ts";
import { addPlatform, createOffer, voucherPlatforms } from "../../src/modules/promo/platforms.ts";
import { publish } from "../../src/modules/catalog/catalog.ts";
import { setPackageContents } from "../../src/modules/packages/packages.ts";
import { createPromoCode, listPromoCodes } from "../../src/modules/promo/promo.ts";

export type MoneyWho = "owner" | "finance" | "frontOffice" | "therapist";
export type MoneyFill = { promos: number; levels: number; members: number; notes: number; questions: number; platforms: number; machines: number; bundles: number; journals: number };
type Tools = {
  as: <R>(who: MoneyWho, fn: (db: pg.PoolClient) => Promise<R>, branchId?: string) => Promise<R>;
  rows: <T extends pg.QueryResultRow>(sql: string, args: unknown[]) => Promise<T[]>;
  tenantId: string; branchId: string; items: Map<string, string>; today: string; skipped: string[];
};
const key = () => randomUUID();

export async function fillMoney({ as, rows, tenantId, branchId, items, today, skipped }: Tools): Promise<MoneyFill> {
  const out: MoneyFill = { promos: 0, levels: 0, members: 0, notes: 0, questions: 0, platforms: 0, machines: 0, bundles: 0, journals: 0 };
  const later = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const facial = items.get("SVC-FAC-GLOW")!, hydra = items.get("SVC-FAC-HYDRA")!;

  // ── Promo forms ── a first visit price, and quiet hours on working days
  await as("owner", async (db) => {
    const have = new Set((await listPromoCodes(db)).map((p) => p.code));
    const term = { validFrom: today, validTo: later(90) };
    if (!have.has("PERTAMA99")) { await createPromoCode(db, key(), "PERTAMA99", 100, { ...term, discountKind: "price", discountValue: 99_000, itemIds: [facial], firstTime: true }); out.promos++; }
    if (!have.has("SIANG20")) { await createPromoCode(db, key(), "SIANG20", 100, { ...term, discountKind: "percent", discountValue: 20, itemIds: [hydra], onDays: [1, 2, 3, 4, 5], fromTime: "10:00", toTime: "15:00" }); out.promos++; }
  });

  // ── Voucher Platform ── two platforms the clinic sells on, each with one treatment
  await as("owner", async (db) => {
    if ((await voucherPlatforms(db)).length) return;
    for (const o of [{ on: "LokaWaktu", name: "Facial glow 60 menit", itemId: facial, price: 450_000 }, { on: "RagaPass", name: "Voucher hydra facial", itemId: hydra, price: 600_000 }]) {
      const platformId = await addPlatform(db, key(), o.on);
      await createOffer(db, key(), { platformId, name: o.name, itemId: o.itemId, price: o.price });
      out.platforms++;
    }
  });

  // ── Mesin EDC & QRIS ── two machines and a sticker at the main branch, and the usual days of two providers; the payments of the last weeks on them, except the newest
  await as("owner", async (db) => {
    if ((await paymentMachines(db)).length) return;
    const add = async (m: Parameters<typeof addMachine>[2]) => { out.machines++; return addMachine(db, key(), m); };
    const [bca, mandiri, sticker] = [
      await add({ kind: "edc", branchId, name: "EDC Bank Contoh A", bank: "Bank Contoh A", usualDays: 1, feePercent: 0.7 }), await add({ kind: "edc", branchId, name: "EDC Bank Contoh B", bank: "Bank Contoh B", usualDays: 2, feePercent: 0.75 }),
      await add({ kind: "qris", branchId, name: "QRIS meja depan", bank: "Bank Contoh A", usualDays: 1, feePercent: 0.3 }),
    ];
    await add({ kind: "paylater", branchId: null, name: "Kredivo", bank: null, usualDays: 3, feePercent: 2.3 });
    await add({ kind: "voucher", branchId: null, name: "LokaWaktu", bank: null, usualDays: 14, feePercent: 12 });
    const taken = await rows<{ receipt_id: string; seq: number; method: string }>(`select receipt_id, seq, method from payments_now where tenant_id = $1 and branch_id = $2 and method in ('edc','qris_manual')
      and reverses_payment_id is null and not is_simulated and received_at > now() - interval '30 days' order by received_at desc, id`, [tenantId, branchId]);
    for (const [i, p] of taken.slice(1).entries()) await chooseMachines(db, p.receipt_id, [{ seq: p.seq, machine: p.method === "qris_manual" ? sticker : i % 3 === 2 ? mandiri : bca }]);
  });

  // ── Bundel ── two packages with a cosmetic to take home
  const goods = new Map((await rows<{ id: string; code: string }>(`select id, code from catalog_items where tenant_id = $1 and code in ('PRD-SUN-50','PRD-TONER-P','PKG-BUNDEL-GLOW','PKG-BUNDEL-PEEL')`, [tenantId])).map((r) => [r.code, r.id]));
  for (const b of [
    { code: "PKG-BUNDEL-GLOW", name: "Bundel Skin Booster dan Facial Glow", price: 2_900_000, services: ["SVC-INJ-BOOSTER", "SVC-FAC-GLOW"].map((c) => ({ code: c, count: 1 })), product: "PRD-SUN-50" },
    { code: "PKG-BUNDEL-PEEL", name: "Bundel Peeling Cerah Berdua", price: 1_200_000, services: [{ code: "SVC-PEEL-BRIGHT", count: 2 }], product: "PRD-TONER-P" },
  ]) {
    const product = goods.get(b.product), services = b.services.map((s) => ({ serviceItemId: items.get(s.code)!, count: s.count }));
    if (goods.has(b.code) || !product || services.some((s) => !s.serviceItemId)) continue;
    await as("owner", async (db) => {
      const v = await publish(db, { kind: "package", code: b.code }, { name: b.name, tax_category: "exempt_medical", tax_basis: "Paket layanan dan produk", normal_price: b.price, installments_allowed: true, validity_days: 90 } as never, "Bundel baru");
      await setPackageContents(db, key(), v.versionId, services, undefined, [{ itemId: product, quantity: 1 }]);
    });
    out.bundles++;
  }

  // ── Program Member ── two levels of the owner; one patient who pays by transfer at the desk
  const levels = await as("owner", async (db) => {
    if (!(await memberLevels(db)).length)
      for (const l of [{ name: "Glow", deposit: 3_000_000, percent: 10 }, { name: "Glow Plus", deposit: 7_500_000, percent: 15 }]) { await createLevel(db, key(), { ...l, days: 365, itemIds: [] }); out.levels++; }
    return memberLevels(db);
  });
  const glow = levels.find((l) => l.name === "Glow" && l.active);
  if (glow && !(await rows(`select 1 from patient_members where tenant_id = $1`, [tenantId])).length) {
    const [who] = await rows<{ id: string }>(`select id from patients where tenant_id = $1 and full_name = 'Olivia Tanuwijaya'`, [tenantId]);
    const [shift] = await rows(`select 1 from cash_shifts where tenant_id = $1 and branch_id = $2 and closed_at is null`, [tenantId, branchId]);
    if (!who || !shift) skipped.push("member: no open shift or patient in this demo");
    else {
      await as("frontOffice", (db) => joinMember(db, key(), who.id, branchId, glow.id, { method: "transfer", amount: glow.deposit, details: { bank: "Bank Contoh A", reference: "TRF-MEMBER-01" } }), branchId);
      out.members++;
    }
  }

  // ── Operan Shift ── what the cashier leaves for the next one
  if (!(await rows(`select 1 from shift_notes where tenant_id = $1`, [tenantId])).length)
    for (const body of ["Kertas struk tinggal satu gulung, sudah pesan ke bagian pembelian.", "Mesin EDC kadang lambat, tunggu sampai struknya keluar."]) {
      await as("frontOffice", (db) => addShiftNote(db, key(), branchId, { body }), branchId);
      out.notes++;
    }

  // ── Pertanyaan Komisi ── one answered, one open, both of the therapist about her own treatments of this month
  if (!(await rows(`select 1 from commission_questions where tenant_id = $1`, [tenantId])).length) {
    const month = today.slice(0, 7);
    const mine = (await as("therapist", (db) => myTreatments(db, month), branchId)).treatments;
    const [counted, waiting] = [mine.find((t) => t.counted), mine.find((t) => !t.counted)];
    if (counted) {
      const { questionId } = await as("therapist", (db) => askQuestion(db, key(), { month, executionId: counted.id, body: "Apakah nilai ini sudah memakai aturan bulan ini?" }), branchId);
      await as("finance", (db) => answerQuestion(db, questionId, "Sudah. Aturannya bisa dilihat dengan menekan baris komisinya."));
      out.questions++;
    }
    await as("therapist", (db) => askQuestion(db, key(), { month, ...(waiting ? { executionId: waiting.id } : {}), body: waiting ? "Kapan tindakan ini masuk komisi?" : "Kapan komisi bulan ini dibayar?" }), branchId);
    out.questions++;
  }

  // ── Jurnal Manual ── one that was not needed, and its counter entry: together nothing, and no account that is compared with a list of its own (cash, stock, debts)
  if (!(await rows(`select 1 from journal_entries where tenant_id = $1 and kind = 'manual'`, [tenantId])).length)
    await as("finance", async (db) => {
      const { entryId } = await postManual(db, key(), { date: today, memo: "Kapas dan sarung tangan dipindah ke biaya bahan", lines: [{ account: "materials_cost", branchId, debit: 25_000 }, { account: "branch_expense", branchId, credit: 25_000 }] });
      await reverseManual(db, key(), { entryId, date: today, memo: "Salah pindah, sejak awal sudah benar di biaya cabang" });
      out.journals += 2;
    });
  return out;
}
