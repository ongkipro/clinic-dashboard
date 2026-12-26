// More of the clinic for a demo: cashier, packages, stock and purchasing, finance, commission. Every step runs the real command of the app at its own hour of the clock.
// The people of this file are its own (content/more-money.json): nobody whom life.ts, desk.ts, today.ts or moved.ts plans is touched. Money comes in by transfer, card or
// QRIS and never in cash: life.ts counts the drawers of the past evenings from its own list. Rows of today lie before the moment of seeding.
// goods.ts and money.ts fill a list only while it is empty, so the rows they would write for refills, requests, shift notes, questions and journals are part of the content here.
import type pg from "pg";
import { type BankCompare, bankCompare, saveBankAccount, saveBankBalance } from "../../src/modules/accounting/cash/bank.ts";
import { recordMove } from "../../src/modules/accounting/cash/cash.ts";
import { postManual, reverseManual } from "../../src/modules/accounting/ledger/ledger.ts";
import { recordGatewaySettlement } from "../../src/modules/accounting/subledgers/subledgers.ts";
import { decideApproval } from "../../src/modules/approvals/approvals.ts";
import { issueKasirInvoice, openKasirInvoice, receivePayment, requestVoid, type Tender } from "../../src/modules/cashier/kasir/kasir.ts";
import { payRefund, requestRefund } from "../../src/modules/cashier/receivables/receivables.ts";
import { addShiftNote, finishShiftNote } from "../../src/modules/cashier/shifts/recap.ts";
import { answerQuestion, askQuestion, attributeSale, type ContributionType, correctPerformer, createRule, decideRuleVersion, myTreatments, newRuleVersion } from "../../src/modules/commission/commission.ts";
import { confirmRoutine, saveRoutine, skipRoutine } from "../../src/modules/expenses/routine.ts";
import { recordExpense, reverseExpense } from "../../src/modules/expenses/expenses.ts";
import { receiveCosted } from "../../src/modules/inventory/costing/costing.ts";
import { noteCountLine } from "../../src/modules/inventory/counts/counts.ts";
import { getTransfer, sendToBranch } from "../../src/modules/inventory/depots/depots.ts";
import { saveDisposalPapers } from "../../src/modules/inventory/papers/papers.ts";
import { type RecallClass, saveRecallLetter } from "../../src/modules/inventory/recall.ts";
import { askGoods, closeRequest, linkRequest } from "../../src/modules/inventory/requests.ts";
import { closeRefill, issueRefill, requestRefill, setRoomLevel } from "../../src/modules/inventory/rooms.ts";
import { takeSample } from "../../src/modules/inventory/samples.ts";
import { type BatchState, cancelCount, disposeBatch, getCount, holdBatch, recordCount, startCount, submitCount } from "../../src/modules/inventory/stock.ts";
import { receiveChecked, releaseBatch } from "../../src/modules/inventory/transfers/transfers.ts";
import { cancelPackage, decideSubstitution, requestSubstitution, topUpBalance } from "../../src/modules/packages/packages.ts";
import { answerReversal, decideReversal, requestReversal } from "../../src/modules/packages/reversal.ts";
import { setInstalmentSchedule } from "../../src/modules/packages/schedules/schedules.ts";
import { registerPatient, sealIdentity } from "../../src/modules/patients/patients.ts";
import { setCosmeticHandover } from "../../src/modules/pharmacy/cosmetics.ts";
import { getDispensing, handOver, prepareDispensing, printLabel, setDispensingUse } from "../../src/modules/pharmacy/pharmacy.ts";
import { type LicenceInput, recordLicence } from "../../src/modules/purchasing/rules/rules.ts";
import { receiveGoods, recordInvoice, recordPayment, savePurchaseOrder, sendPurchaseOrder } from "../../src/modules/purchasing/payables/payables.ts";
import { returnToSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers.ts";
import { correctRecordPerformer } from "../../src/modules/treatment/performer.ts";
import text from "./content/more-money.json";
import { allChecks, key, type Team, type timeline, wib, type World } from "./life.ts";
import { pastMidnight } from "./today.ts";

const MIN = 60_000;
type Line = [string, number];

export function planMoreMoney(w: World, t: ReturnType<typeof timeline>) {
  const { as } = w;
  const { OWN, MGR, FIN, PUR, PH } = w.staff;
  const branchOf = (home: string) => (home === "b1" ? w.b1 : w.b2);
  const at = (d: number, hhmm: string) => wib(w.day(d), hhmm);
  const now = w.realNow();
  const opened = pastMidnight(w, 7);
  /** So many minutes before the moment of seeding, after the drawers of today were opened (today.ts: six minutes past midnight at the earliest). */
  const before = (minutes: number) => Math.max(opened, now - minutes * MIN);
  /** `run` at that hour; left out when the hour has not come yet. */
  const plan = (when: number, run: () => Promise<void>) => { if (when <= now) t.plan(when, run); };
  /** The team that works at a branch at an hour: they change at 15.00. */
  const teamAt = (home: string, hour: number): Team => w.teams[(home === "b1") === hour < 15 ? 0 : 1];
  const read = async <T extends pg.QueryResultRow>(sql: string, args: unknown[]) => (await w.owner.query<T>(sql, args)).rows;
  const idOf = async (what: string, sql: string, args: unknown[]) => {
    const [r] = await read<{ id: string }>(sql, args);
    if (!r) throw new Error(`demo seed: ${what} is not there`);
    return r.id;
  };
  const item = (code: string) => {
    const id = w.stock.get(code);
    if (!id) throw new Error(`demo seed: no stock item ${code}`);
    return id;
  };
  const lines = (xs: unknown) => (xs as Line[]).map(([code, quantity]) => ({ itemId: item(code), quantity: String(quantity) }));
  const pdf = (title: string) => ({ name: `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf`, content: w.pdf(title) });
  const decide = (approvalId: string, yes: boolean, reason: string) => as(OWN, (db) => decideApproval(db, approvalId, yes, reason));
  const waiting = (type: string, subject: string) => idOf(`the approval ${type}`, `select id from approvals where type = $1 and subject_id = $2 and state = 'pending'`, [type, subject]);
  const batchOf = (branch: string, batchNo: string) => idOf(`batch ${batchNo}`, `select id from stock_batches where branch_id = $1 and batch_no = $2`, [branch, batchNo]);
  /** A batch in use with enough in the main store, the one that lasts longest, so that the shelf of the visits stays as it is. */
  const plenty = (branch: string, code: string, quantity: number) => idOf(`${quantity} of ${code}`, `select b.id from stock_batches b join batch_holdings h on h.batch_id = b.id
    where b.item_id = $1 and h.depot_id = $2 and h.quantity >= $3 and b.state = 'active' and b.expiry > $4 order by b.expiry desc, b.id limit 1`, [item(code), w.mainDepot[branch], quantity, w.day(30)]);

  // ── The people ──
  const known = new Map<string, Promise<string>>();
  const person = (code: string, branch: string) => {
    const had = known.get(code);
    if (had) return had;
    const n = text.people.findIndex((p) => p.code === code), p = text.people[n];
    const made = as(w.fo[branch], async (db) => {
      const { tenant_id } = (await db.query<{ tenant_id: string }>(`select tenant_id from branches where id = $1`, [branch])).rows[0];
      const sealed = await sealIdentity(db, tenant_id, "nik", `999901${2000000001 + n}`);
      const r = await registerPatient(db, { full_name: p.name, birth_date: p.birth, sex: "female", phone: `+62811000095${String(n + 1).padStart(2, "0")}`, identity_type: "nik", religion: "islam", occupation: p.occupation,
        education: "s1", marital_status: p.marital, address: `Jl. Contoh Anggrek No. ${n + 3}, Jakarta`, branch_id: branch, guardian: null }, { enc: sealed.enc, bidx: sealed.bidx }, "new");
      if (!r.ok) throw new Error(`demo seed: ${p.name} was refused (${r.code})`);
      return r.patientId;
    }, { branchId: branch });
    known.set(code, made);
    return made;
  };

  // ── Bills and payments ──
  let trace = 700_000;
  const cards = new Map<string, number>(); // by branch, method and day: what the bank still has to pay out for this file's sales
  const tender = (method: string, amount: number, branch: string): Tender => {
    const no = String(++trace);
    if (method === "transfer") return { method, amount, details: { bank: "Bank Contoh A", reference: `TRF-${no}` } };
    if (method !== "edc" && method !== "qris_manual") throw new Error(`demo seed: no tender ${method} in more-money.ts`);
    const day = new Date(Date.now() + 7 * 60 * MIN).toISOString().slice(0, 10), k = `${branch}:${method}:${day}`;
    cards.set(k, (cards.get(k) ?? 0) + amount);
    return method === "edc" ? { method, amount, details: { card_type: "debit", bank: "Bank Contoh B", trace: no, approval_code: `MM${no.slice(-4)}` } } : { method, amount, details: { reference: `QRIS-${no}` } };
  };
  const bill = async (branch: string, patientId: string, xs: Line[], itemOf = (code: string) => w.products.get(code)!.itemId) => {
    const o = { branchId: branch }, fo = w.fo[branch];
    const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { patientId }), o);
    return { invoiceId, total: (await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, xs.map(([code, quantity]) => ({ itemId: itemOf(code), quantity }))), o)).total };
  };
  const pay = async (branch: string, b: { invoiceId: string }, amount: number, method: string, team: Team) => {
    await as(w.fo[branch], (db) => receivePayment(db, key(), b.invoiceId, [tender(method, amount, branch)]), { branchId: branch });
    await as(w.fo[branch], (db) => attributeSale(db, key(), b.invoiceId, { closingBcId: team.bc.staffId, reason: "BC dipilih saat pembayaran" }), { branchId: branch });
  };
  /** The pharmacy hands over what a bill without a visit sold. */
  const hand = async (branch: string, invoiceId: string) => {
    const o = { branchId: branch };
    for (const { id } of await read<{ id: string }>(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1 and d.state = 'queued' order by d.id`, [invoiceId])) {
      await as(PH, (db) => prepareDispensing(db, key(), id, w.mainDepot[branch]), o);
      await as(PH, async (db) => {
        const d = await getDispensing(db, id);
        if (d.use_open) await setDispensingUse(db, key(), id, true);
        if (!d.label) await printLabel(db, key(), id);
        await handOver(db, key(), id, { checks: allChecks(d) });
      }, o);
    }
  };
  // The bank pays the cards of this file two days later, less its fee; what was taken since is still under way.
  const payOut = (d: number, home: string, method: string) => plan(at(d + 2, "08:05"), async () => {
    const branch = branchOf(home), k = `${branch}:${method}:${w.day(d)}`, gross = cards.get(k) ?? 0;
    if (!gross) return;
    cards.delete(k);
    await as(FIN, (db) => recordGatewaySettlement(db, key(), { branchId: branch, method: method as "edc" | "qris_manual", settledOn: w.day(d + 2), gross, received: gross - Math.round(gross * (method === "edc" ? 0.01 : 0.007)),
      reference: `CAIR-TK-${method === "edc" ? "EDC" : "QRIS"}-${home === "b1" ? "KMG" : "MNT"}-${w.day(d + 2)}` }));
  });

  for (const s of text.sales) {
    plan(at(s.day, s.at), async () => {
      const branch = branchOf(s.home), b = await bill(branch, await person(s.who, branch), s.lines as Line[]);
      await pay(branch, b, b.total, s.tender, teamAt(s.home, Number(s.at.slice(0, 2))));
      await hand(branch, b.invoiceId);
    });
    if (s.tender !== "transfer") payOut(s.day, s.home, s.tender);
  }
  for (const s of text.today)
    plan(before(s.before), async () => {
      const branch = branchOf(s.home), b = await bill(branch, await person(s.who, branch), s.lines as Line[]);
      if (s.end === "paid") await pay(branch, b, b.total, s.tender, teamAt(s.home, new Date(now + 7 * 60 * MIN).getUTCHours()));
    });
  // One bill, one refund: of a product nobody took along yet.
  for (const f of text.refunds)
    plan(at(f.day, "12:10"), async () => {
      const branch = branchOf(f.home), o = { branchId: branch }, fo = w.fo[branch];
      const b = await bill(branch, await person(f.who, branch), [[f.product, 1]]);
      await pay(branch, b, b.total, "transfer", teamAt(f.home, 12));
      const line = await idOf("the line to refund", `select id from invoice_lines where invoice_id = $1`, [b.invoiceId]);
      const refundIn = (minutes: number, run: () => Promise<void>) => t.plan(at(f.day, "12:10") + minutes * MIN, run);
      refundIn(95, async () => {
        await as(fo, (db) => requestRefund(db, key(), line, { amount: b.total, reason: f.reason, destination: f.to as "balance" | "cash" }), o);
        if (f.to === "balance") return;
        const refundId = await idOf("the refund", `select id from refunds where invoice_line_id = $1`, [line]);
        refundIn(200, async () => {
          await decide(await waiting("refund_exception", refundId), f.end !== "refused", f.answer!);
          if (f.end === "paid") await as(FIN, (db) => payRefund(db, key(), refundId, "transfer", { bank: "Bank Contoh A", reference: `TRF-KEMBALI-${++trace}` }));
          if (f.end === "refused") await hand(branch, b.invoiceId);
        });
      });
    });
  for (const v of text.voids)
    plan(at(v.day, "13:05"), async () => {
      const branch = branchOf(v.home), b = await bill(branch, await person(v.who, branch), [[v.product, 1]]);
      const { approvalId } = await as(w.fo[branch], (db) => requestVoid(db, key(), b.invoiceId, v.reason), { branchId: branch });
      t.plan(at(v.day, "15:55"), async () => {
        await decide(approvalId, v.approve, v.answer);
        if (v.approve) return;
        await pay(branch, b, b.total, "transfer", teamAt(v.home, 16));
        await hand(branch, b.invoiceId);
      });
    });
  // Cosmetics that are paid go over the counter of the front office too, once the pharmacist allows it.
  plan(at(-5, "09:05"), async () => { for (const branchId of [w.b1, w.b2]) await as(PH, (db) => setCosmeticHandover(db, key(), true), { branchId }); });
  for (const n of text.notes)
    plan(n.day === 0 ? before(12) : at(n.day, "19:35"), async () => {
      const branch = branchOf(n.home), o = { branchId: branch };
      const id = await as(w.fo[branch], (db) => addShiftNote(db, key(), branch, { body: n.body }), o);
      if (n.done) t.plan(at(n.day + 1, "08:20"), async () => void (await as(w.fo[branch], (db) => finishShiftNote(db, id), o)));
    });

  // ── Packages ── some about to end, one paid in parts, one cancelled, and swaps of a session in every state
  const sold = new Map<string, string>();
  const bought = (code: string) => {
    const id = sold.get(code);
    if (!id) throw new Error(`demo seed: package ${code} was not sold`);
    return id;
  };
  for (const p of text.packages) {
    plan(at(p.day, p.at), async () => {
      const branch = branchOf(p.home), kind = w.packages[p.package as "glow" | "laser" | "peel"];
      const b = await bill(branch, await person(p.who, branch), [[p.package, 1]], () => kind.itemId);
      await pay(branch, b, p.pays ?? b.total, p.tender, teamAt(p.home, Number(p.at.slice(0, 2))));
      const packageId = await idOf("the package", `select id from packages where invoice_id = $1`, [b.invoiceId]);
      sold.set(p.code, packageId);
      if (p.instalments) await as(w.fo[branch], (db) => setInstalmentSchedule(db, key(), { packageId }, (p.instalments as [number, number][]).map(([d, amount]) => ({ dueOn: w.day(d), amount }))), { branchId: branch });
    });
    if (p.tender !== "transfer") payOut(p.day, p.home, p.tender);
  }
  const c = text.cancelled;
  plan(at(c.day, c.at), async () => void (await as(MGR, (db) => cancelPackage(db, key(), bought(c.code), c.reason), { branchId: branchOf(c.home) })));
  for (const s of text.swaps)
    plan(at(s.day, s.at), async () => {
      const branch = branchOf(s.home), o = { branchId: branch };
      const session = await idOf("a session to swap", `select id from package_sessions where package_id = $1 and state = 'available' order by seq limit 1`, [bought(s.code)]);
      const { substitutionId } = await as(w.fo[branch], (db) => requestSubstitution(db, key(), session, w.services.get(s.to)!.itemId, s.reason), o);
      if (s.end === "pending") return;
      const doc = teamAt(s.home, Number(s.at.slice(0, 2)) + 1).doc;
      t.plan(at(s.day, s.at) + 60 * MIN, async () => void (await as(doc, (db) => decideSubstitution(db, key(), substitutionId, s.end === "approved", s.answer ?? null), o)));
    });
  for (const u of text.topUps)
    plan(at(u.day, u.at), async () => {
      const branch = branchOf(u.home), who = await person(u.who, branch);
      await as(w.fo[branch], (db) => topUpBalance(db, key(), who, null, { method: "transfer", amount: u.amount, details: { bank: "Bank Contoh A", reference: `TRF-SALDO-${++trace}` } }), { branchId: branch });
    });
  // A counted session that the patient disputes: the room answers, then the owner decides.
  const staff = new Map([...w.teams.flatMap((x) => [x.doc, x.nurse, x.therapist])].map((a) => [a.staffId, a]));
  const disputed: string[] = [];
  for (const v of text.reversals)
    plan(at(v.day, "11:50"), async () => {
      const branch = branchOf(v.home), o = { branchId: branch };
      const [s] = await read<{ id: string; by: string }>(`select s.id, e.performer_staff_id as by from package_sessions s join treatment_executions e on e.id = s.reserved_execution_id
        where s.state = 'redeemed' and s.redeemed_branch_id = $1 and s.redeemed_at < now() - interval '1 day' and s.id <> all($2::uuid[]) and e.performer_staff_id = any($3::uuid[])
          and not exists (select 1 from treatment_performer_corrections x where x.execution_id = e.id) order by s.redeemed_at desc, s.id limit 1`, [branch, disputed, [...staff.keys()]]);
      if (!s) return; // no package was used at this branch yet
      disputed.push(s.id);
      const { reversalId } = await as(w.fo[branch], (db) => requestReversal(db, key(), s.id, v.reason), o);
      if (v.end === "requested") return;
      t.plan(at(v.day, "14:05"), async () => void (await as(staff.get(s.by)!, (db) => answerReversal(db, key(), reversalId, v.end !== "denied", v.answer!), o)));
      // Refused here by choice; an approved one is no difference on Rekonsiliasi any more (0637).
      if (v.end === "rejected") t.plan(at(v.day, "16:45"), async () => void (await as(OWN, (db) => decideReversal(db, key(), reversalId, false, v.decision!))));
    });

  // ── Purchasing ── four more suppliers, their orders in every state, and the goods that came with them
  const suppliers = new Map<string, string>();
  plan(at(-w.days, "13:30"), async () => {
    const licence = (supplierId: string, l: { kind: string; no: string; certificate: string; until: number }) =>
      as(PUR, (db) => recordLicence(db, key(), supplierId, { kind: l.kind as LicenceInput["kind"], licenceNo: l.no, certificateNo: l.certificate, certificateUntil: w.day(l.until) }));
    await licence(w.supplier, text.mainLicence);
    for (const s of text.suppliers) {
      const { supplierId } = await as(PUR, (db) => saveSupplier(db, key(), null, { name: s.name, contactName: s.contactName, phone: s.phone, email: s.email, address: s.address, paymentTermsDays: s.terms, active: !s.inactive }));
      suppliers.set(s.code, supplierId);
      if (s.licence) await licence(supplierId, s.licence);
    }
  });
  for (const p of text.orders)
    plan(at(p.day, p.at), async () => {
      const branch = branchOf(p.home), o = { branchId: branch }, supplierId = suppliers.get(p.supplier)!;
      const terms = text.suppliers.find((s) => s.code === p.supplier)!.terms;
      const { poId } = await as(PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId, branchId: branch, expectedDate: w.day(p.day + p.comes), note: p.note, lines: (p.lines as Line[]).map(([code, n]) => ({ itemId: item(code), quantity: String(n), unitPrice: w.costs.get(code)! })) }));
      await as(PUR, (db) => sendPurchaseOrder(db, key(), poId));
      if (!p.batches.length) return;
      t.plan(at(p.day + p.comes, "10:05"), async () => {
        const got = p.batches as [string, string, number][];
        const { receiptId } = await as(PH, (db) => receiveGoods(db, key(), branch, { supplierId, poId, deliveryNote: `SJ-${p.code}`, lines: got.map(([code, batchNo, n]) => ({ itemId: item(code), batchNo, expiry: w.day(620), quantity: String(n), unitCost: w.costs.get(code)! })) }), o);
        t.plan(at(p.day + p.comes, "15:35"), async () => {
          const d = p.day + p.comes, total = got.reduce((s, [code, , n]) => s + w.costs.get(code)! * n, 0);
          const rows = (await as(PUR, (db) => db.query<{ id: string }>(`select id from supplier_receipts where source_kind = 'goods_receipt' and source_id = $1`, [receiptId]))).rows;
          const { invoiceId } = await as(PUR, (db) => recordInvoice(db, key(), branch, { supplierId, number: p.bill, invoiceDate: w.day(d), dueDate: w.day(d + terms), lines: rows.map((r) => ({ receiptId: r.id })) }));
          for (const [after, part] of p.pays as [number, number][])
            t.plan(at(d + after, "14:30"), async () => {
              const amount = Math.round(total * part);
              await as(FIN, (db) => recordPayment(db, key(), branch, { supplierId, amount, method: "bank_transfer", paidOn: w.day(d + after), reference: `TRF-${p.code}-${after}`, allocations: [{ invoiceId, amount }] }));
            });
        });
      });
    });
  const back = text.supplierReturn;
  plan(at(back.day, "13:15"), async () => {
    const branch = branchOf(back.home), batchId = await batchOf(branch, back.batch), supplierId = suppliers.get(text.orders.find((p) => p.code === back.order)!.supplier)!;
    await as(PUR, (db) => returnToSupplier(db, key(), branch, { supplierId, batchId, quantity: String(back.quantity), reason: "damaged", note: back.note, depotId: w.mainDepot[branch] }));
  });

  // ── Stock ── batches held, let go and recalled; counts in every state; goods between branches and rooms
  for (const h of text.holds) {
    const branch = branchOf(h.home), o = { branchId: branch };
    plan(at(h.day, h.at), async () => {
      const batchId = await batchOf(branch, h.batch);
      await as(PH, (db) => holdBatch(db, key(), batchId, h.state as BatchState, h.reason), o);
      const l = h.letter, r = h.release;
      if (l) await as(PH, (db) => saveRecallLetter(db, key(), batchId, { class: l.class as RecallClass, letterNo: l.no, letterDate: w.day(l.day), returnBy: w.day(l.returnBy), note: l.note }), o);
      if (r) t.plan(at(r.day, r.at), async () => void (await as(PH, (db) => releaseBatch(db, key(), batchId, r.reason, pdf(r.paper)), o)));
    });
  }
  for (const n of text.counts)
    plan(at(n.day, "20:20"), async () => {
      const o = { branchId: branchOf(n.home) };
      const { countId } = await as(PH, (db) => startCount(db, key(), false, [item(n.item)]), o);
      if (n.end === "cancelled") return void (await as(PH, (db) => cancelCount(db, key(), countId), o));
      const rows = (await as(PH, (db) => getCount(db, countId), o)).lines;
      const odd = rows.reduce((a, l) => (l.system_qty! > a.system_qty! ? l : a)); // the difference lies in the largest batch
      for (const l of rows) await as(PH, (db) => recordCount(db, key(), countId, l.id, String(l.system_qty! - (l === odd ? n.off : 0))), o);
      await as(PH, (db) => noteCountLine(db, key(), countId, odd.id, n.why), o);
      await as(PH, (db) => submitCount(db, key(), countId, n.reason), o);
      if (n.end === "rejected") t.plan(at(n.day + 1, "09:40"), async () => void (await decide(await waiting("stock_adjustment", countId), false, n.answer!)));
    });
  plan(before(22), async () => {
    const o = { branchId: branchOf(text.countToday.home) };
    const { countId } = await as(PH, (db) => startCount(db, key(), false, text.countToday.items.map(item)), o);
    const [first] = (await as(PH, (db) => getCount(db, countId), o)).lines;
    await as(PH, (db) => recordCount(db, key(), countId, first.id, String(first.system_qty!)), o);
  });
  for (const m of text.transfers)
    plan(at(m.day, "15:10"), async () => {
      const from = branchOf(m.from), to = from === w.b1 ? w.b2 : w.b1, batchId = await plenty(from, m.item, m.quantity);
      const asked = m.asked ? (await as(PH, (db) => askGoods(db, key(), { toBranchId: from, neededBy: w.day(m.day + 2), note: m.asked!, lines: [{ itemId: item(m.item), quantity: String(m.quantity) }] }), { branchId: to })).requestId : null;
      const transferId = await as(PH, async (db) => {
        const sent = await sendToBranch(db, key(), { fromDepotId: w.mainDepot[from], toBranchId: to, lines: [{ batchId, quantity: String(m.quantity) }] });
        if (asked) await linkRequest(db, key(), asked, { transferId: sent.transferId });
        return sent.transferId;
      }, { branchId: from });
      t.plan(at(m.day + 1, "10:35"), async () => {
        const [line] = (await as(PH, (db) => getTransfer(db, transferId), { branchId: to })).lines;
        await as(PH, (db) => receiveChecked(db, key(), transferId, { depotId: null, checked: true, lines: [{ lineId: line.id, good: String(m.quantity), damaged: "0" }] }), { branchId: to });
      });
    });
  for (const q of text.requests)
    plan(at(q.day, "11:15"), async () => {
      const own = { branchId: branchOf(q.home) };
      const { requestId } = await as(PH, (db) => askGoods(db, key(), { toBranchId: q.to && branchOf(q.to), neededBy: w.day(q.day + 4), note: q.note, lines: [{ itemId: item(q.item), quantity: String(q.quantity) }] }), own);
      if (q.end === "refused") t.plan(at(q.day, "13:45"), async () => void (await as(PH, (db) => closeRequest(db, key(), requestId, "refused", q.answer!), { branchId: branchOf(q.to!) })));
      if (q.end === "cancelled") t.plan(at(q.day + 1, "09:25"), async () => void (await as(PH, (db) => closeRequest(db, key(), requestId, "cancelled", null), own)));
    });
  plan(before(16), async () => void (await as(PH, (db) => askGoods(db, key(), { toBranchId: w.b1, neededBy: w.day(2), note: "Menipis di Menteng", lines: [{ itemId: item("PRD-NIACIN"), quantity: "3" }, { itemId: item("MAT-GAUZE"), quantity: "100" }] }), { branchId: w.b2 })));
  plan(at(-w.days, "14:15"), async () => {
    for (const [home, code, par] of text.levels as [string, string, number][]) await as(PH, (db) => setRoomLevel(db, key(), w.roomDepot[branchOf(home)], item(code), String(par)), { branchId: branchOf(home) });
  });
  for (const f of text.refills)
    plan(f.day === 0 ? before(18) : at(f.day, "09:15"), async () => {
      const branch = branchOf(f.home), o = { branchId: branch }, xs = lines(f.lines);
      const { refillId } = await as(w.teams[f.home === "b1" ? 0 : 1].nurse, (db) => requestRefill(db, key(), w.roomDepot[branch], { lines: xs, note: f.note }), o);
      if (f.end === "open") return;
      t.plan(at(f.day, "09:45"), async () => {
        if (f.end === "issued") await as(PH, (db) => issueRefill(db, key(), refillId, { fromDepotId: w.mainDepot[branch], lines: xs }), o);
        else await as(PH, (db) => closeRefill(db, key(), refillId, f.answer!), o);
      });
    });
  for (const s of text.samples)
    plan(at(s.day, "10:25"), async () => {
      const branch = branchOf(s.home), batchId = await plenty(branch, s.item, 1);
      await as(PH, (db) => takeSample(db, key(), { batchId, depotId: w.mainDepot[branch], quantity: "1", usedBy: teamAt(s.home, 10).bc.staffId, note: s.note }), { branchId: branch });
    });
  const x = text.disposal;
  plan(at(-w.days, "16:40"), async () => {
    const branch = branchOf(x.home), o = { branchId: branch };
    const { batchId } = await as(PH, (db) => receiveCosted(db, key(), branch, { itemId: item(x.item), batchNo: x.batch, expiry: w.day(x.expires), quantity: String(x.quantity), reason: "stok_awal", unitCost: w.costs.get(x.item)! }), o);
    // Set apart at once: the shortest date is sold first, and a sale of any visit would take it before it is destroyed.
    await as(PH, (db) => holdBatch(db, key(), batchId, "quarantined", x.apart), o);
    t.plan(at(x.day, "14:55"), async () => {
      const { id } = await as(PH, (db) => disposeBatch(db, key(), { batchId, quantity: String(x.quantity), witnessId: w.teams[1].nurse.staffId, reason: x.reason }), o);
      // What was set apart needs a second yes before it leaves the stock.
      t.plan(at(x.day, "16:35"), async () => {
        await decide(await waiting("disposal", id), true, x.answer);
        await as(PH, (db) => saveDisposalPapers(db, key(), id, { packagingDestroyed: true, handlerName: x.handler, handoverNo: x.paper }), o);
      });
    });
  });

  // ── Commission ── rules in every state, questions of the staff, and treatments that stood on the wrong name
  for (const r of text.rules)
    plan(at(r.day, "09:55"), async () => {
      const catalogItemId = r.package ? w.packages[r.package as "laser"].itemId : r.service ? w.services.get(r.service)!.itemId : r.product ? w.products.get(r.product)!.itemId : null;
      const { versionId } = await as(FIN, (db) => createRule(db, key(), { contributionType: r.type as ContributionType, name: r.name, catalogItemId, ...(r.fixed ? { kind: "fixed", fixedAmount: r.fixed } : { kind: "percent", basisPoints: r.percent! }) }));
      if (r.end === "draft") return;
      t.plan(at(r.day, "16:15"), async () => {
        await as(OWN, (db) => decideRuleVersion(db, key(), versionId, r.end === "cancelled" ? "cancel" : "activate"));
        if (r.end === "ended") t.plan(at(r.until!, "16:15"), async () => void (await as(OWN, (db) => decideRuleVersion(db, key(), versionId, "end"))));
      });
    });
  plan(at(text.newValue.day, "10:15"), async () => {
    const rule = await idOf("the rule of the treatments", `select id from commission_rules where name = $1`, [text.newValue.rule]);
    await as(FIN, (db) => newRuleVersion(db, key(), rule, { kind: "fixed", fixedAmount: text.newValue.fixed }));
  });
  for (const q of text.questions)
    plan(at(q.day, "18:45"), async () => {
      const month = w.day(q.day).slice(0, 7), who = w.teams[0][q.who as keyof Team], o = { branchId: w.b2 };
      const about = q.who === "bc" ? undefined : (await as(who, (db) => myTreatments(db, month), o)).treatments.find((x) => x.counted === q.counted);
      const { questionId } = await as(who, (db) => askQuestion(db, key(), { month, body: q.body, ...(about ? { executionId: about.id } : {}) }), o);
      if (q.answer) t.plan(at(q.day + 1, "10:20"), async () => void (await as(FIN, (db) => answerQuestion(db, questionId, q.answer!))));
    });
  for (const f of text.performers)
    plan(at(f.day, "17:25"), async () => {
      const branch = branchOf(f.home), o = { branchId: branch };
      // The record is corrected by who it names, with a second factor: of the treatment staff only the doctors have one.
      const docs = w.teams.map((x) => x.doc);
      const [e] = await read<{ id: string; by: string }>(`select e.id, e.performer_staff_id as by from treatment_executions e
        where e.branch_id = $1 and e.state = 'finished' and e.counted and e.finished_at < now() - interval '20 hours' and e.performer_staff_id = any($2::uuid[])
          and not exists (select 1 from treatment_performer_corrections x where x.execution_id = e.id) and not exists (select 1 from package_sessions s where s.reserved_execution_id = e.id)
        order by e.finished_at desc, e.id limit 1`, [branch, docs.map((x) => x.staffId)]);
      if (!e) return; // no doctor treated here lately
      const [doc, other] = docs[0].staffId === e.by ? docs : [docs[1], docs[0]], really = other.staffId, s = await w.stepUp(doc);
      await as(doc, (db) => correctRecordPerformer(db, key(), e.id, really, f.reason, s.stepUp), { ...o, session: s.binding });
      if (f.end === "recorded") return;
      const { correctionId } = await as(w.fo[branch], (db) => correctPerformer(db, key(), e.id, really, f.reason), o);
      if (f.end === "approved") t.plan(at(f.day + 1, "09:50"), async () => void (await decide(await waiting("attribution_correction", correctionId), true, f.answer!)));
    });

  // ── Finance ── the bank at the end of every month, costs that come back, a wrong expense, journals by hand, petty cash
  const accounts: string[] = [];
  for (let d = -w.days + 7; d <= 0; d++) {
    if (!w.day(d).endsWith("-01")) continue;
    plan(at(d + 1, "09:30"), async () => {
      if (!accounts.length) for (const b of text.banks) accounts.push((await as(FIN, (db) => saveBankAccount(db, key(), { name: b.name, last4: b.last4 }))).accountId);
      const month = w.day(d - 1).slice(0, 7), { book }: BankCompare = await as(FIN, (db) => bankCompare(db, month));
      if (book === null || book <= text.bankFee.amount) return; // nothing to compare with
      const part = (n: number) => Math.floor((book * text.banks[n].part) / 100_000) * 100_000;
      const latest = d > -27; // the bank fee of the last month is not in the books yet
      const own = book - part(1) - part(2) - (latest ? text.bankFee.amount : 0);
      for (const [n, balance] of [own, part(1), part(2)].entries()) await as(FIN, (db) => saveBankBalance(db, key(), { accountId: accounts[n], month, balance, note: latest && n === 0 ? text.bankFee.note : null }));
    });
  }
  const category = (name: string) => idOf(`category ${name}`, `select id from expense_categories where name = $1`, [name]);
  // Written down in the middle of the eight weeks; a cost that desk.ts books by itself (the rent) starts next month.
  const START = -30;
  const months = [...new Set(Array.from({ length: 1 - START }, (_, i) => w.day(START + i).slice(0, 7)))];
  for (const r of text.routine)
    plan(at(START, "14:10"), async () => {
      const branch = branchOf(r.home), categoryId = await category(r.category);
      const next = w.day(32 - Number(w.day(0).slice(8))).slice(0, 7); // the first of this month and 31 days: always the month after this one
      const due = (m: string) => `${m}-${String(r.day).padStart(2, "0")}`;
      const open = months.filter((m) => due(m) > w.day(START));
      const { costId } = await as(FIN, (db) => saveRoutine(db, key(), branch, { categoryId, name: r.name, amount: r.amount, day: r.day, firstMonth: r.next ? next : (open[0] ?? next) }));
      for (const m of r.next ? [] : open)
        plan(wib(due(m), "10:40"), async () => {
          if (r.skips) await as(FIN, (db) => skipRoutine(db, key(), branch, costId, m, r.skips!));
          else await as(FIN, (db) => confirmRoutine(db, key(), branch, costId, m, { businessDate: due(m), amount: r.amount, funding: "bank", description: r.name }));
        });
    });
  const wrong = text.wrongExpense;
  plan(at(wrong.day, "12:55"), async () => {
    const branch = branchOf(wrong.home), categoryId = await category(wrong.category);
    const { expenseId } = await as(FIN, (db) => recordExpense(db, key(), branch, { categoryId, businessDate: w.day(wrong.day), amount: wrong.amount, funding: "bank", description: wrong.text }), { branchId: branch });
    t.plan(at(wrong.day + 1, "09:10"), async () => void (await as(FIN, (db) => reverseExpense(db, key(), expenseId, wrong.reason))));
  });
  for (const j of text.journals)
    plan(at(j.day, "16:35"), async () => {
      const branchId = branchOf(j.home), date = w.day(j.day);
      const { entryId } = await as(FIN, (db) => postManual(db, key(), { date, memo: j.memo, lines: [{ account: j.debit, branchId, debit: j.amount }, { account: j.credit, branchId, credit: j.amount }] }));
      if (j.back) await as(FIN, (db) => reverseManual(db, key(), { entryId, date, memo: j.back! }));
    });
  plan(at(text.pettyCash.day, "11:35"), async () => {
    for (const [code, branch] of [["KMG", w.b1], ["MNT", w.b2]] as const)
      await as(FIN, (db) => recordMove(db, key(), branch, { kind: "fill", amount: text.pettyCash.amount, date: w.day(text.pettyCash.day), reference: `KAS-KECIL-${code}-02`, note: text.pettyCash.note }));
  });
}
