// Piutang & Refund (UX-14, PR-21/37/15, T-078): every route (/piutang, a receivable, Ajukan Refund, a refund) and the actions.
// Each run seeds in B a paid counter tagihan with a cash refund requested and a balance refund paid, and an open receivable
// (seeded on the owner pool: its real path needs a performed addition); then runs as the caller's own FO/cashier and owner:
// B's rows are absent from the lists or not found; every write on B's rows is refused. As B's staff (positive control)
// everything succeeds. Synthetic data (MIG-2).
import { CommandError } from "../../../src/lib/command";
import { cancelApproval, decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { cancelPayment, correctionSheet, correctMethod } from "../../../src/modules/cashier/corrections/corrections";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import {
  collectReceivable, convertToReceivable, payRefund, piutang, receivableSource, refundOptions, refundPicks, requestRefund, requestWriteOff, writeOffAsOwner,
} from "../../../src/modules/cashier/receivables/receivables";
import { payoutOptions, refundDetail, refundList, refundsToPay, requestPayout, takeOffLine, withdrawRefund } from "../../../src/modules/cashier/refunds/refunds";
import { saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { defineCases, type IsolationEnv } from "../case";
import { asStaff } from "../as-staff";

process.env.DEPLOY_ENV = "local";

type CaseRole = "fo_cashier" | "owner" | "pharmacist";
const accOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.ptg78.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Piutang ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role !== "owner") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(k, acc);
  return acc;
}
const as = asStaff(member);
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);

let runs = 0;
type Seed = { name: string; patient: string; invoice2: string; line2: string; cashRefund2: string; invoice: string; line: string; cashRefund: string; paidRefund: string; receivable: string; receivable2: string; visit: string; visit2: string; slip: { id: string; receipt_id: string }; correction: string };
const latest = new Map<string, Seed>();
const items = new Map<string, string>();
async function victim(env: IsolationEnv): Promise<Seed> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const k = () => crypto.randomUUID();
  const n = ++runs;
  let item = items.get(t);
  if (!item) {
    item = (await as(env, t, b, "owner", (db) => publish(db, { kind: "product", code: `PTG-${t.slice(0, 6).toUpperCase()}` },
      { name: "Produk Rahasia Piutang", tax_category: "non_object", tax_basis: "Barang", normal_price: 10_000 } as never, "Produk"))).itemId;
    await as(env, t, b, "pharmacist", (db) => saveItem(db, k(), null, { catalogItemId: item!, unit: "pcs", storage: "ruang", highValue: false, active: true }));
    items.set(t, item);
  }
  const name = `Pasien Rahasia Piutang ${t.slice(0, 8)} ${n}`;
  const id = crypto.randomUUID().replace(/-/g, "");
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $3, '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t, b, name, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  const { invoiceId: invoice } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { counter: true, patientId: patient }));
  await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), invoice, [{ itemId: item!, quantity: 3 }]));
  await as(env, t, b, "fo_cashier", (db) => receivePayment(db, k(), invoice, [{ method: "cash", amount: 30_000, cashTendered: 30_000 }]));
  const line = (await env.owner.query(`select id from invoice_lines where invoice_id = $1`, [invoice])).rows[0].id as string;
  const paid = await as(env, t, b, "fo_cashier", (db) => requestRefund(db, k(), line, { amount: 10_000, reason: "Refund ke saldo B" }) /* one whole unit that was not handed over: no approval (0249) */);
  // 0634: one refund of an item waits at a time, so each that waits has a sale of its own and `line` stays free for the attempts
  const ownSale = async () => {
    const { invoiceId } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { counter: true, patientId: patient }));
    await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: item!, quantity: 1 }]));
    await as(env, t, b, "fo_cashier", (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: 10_000, cashTendered: 10_000 }]));
    return (await env.owner.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string;
  };
  const cashLine = await ownSale();
  const cash = await as(env, t, b, "fo_cashier", (db) => requestRefund(db, k(), cashLine, { amount: 5_000, destination: "cash", reason: "Refund tunai B" }));
  // Approved by B's owner, so paying it is a write B itself can make (the positive control).
  await as(env, t, b, "owner", (db) => decideApproval(db as never, cash.approval_id!, true));
  // P02, P05 (0249): an approved refund to withdraw, and an unpaid bill with an item to take off.
  const cashLine2 = await ownSale();
  const cash2 = await as(env, t, b, "fo_cashier", (db) => requestRefund(db, k(), cashLine2, { amount: 5_000, destination: "cash", reason: "Refund tunai B kedua" }));
  await as(env, t, b, "owner", (db) => decideApproval(db as never, cash2.approval_id!, true));
  const { invoiceId: invoice2 } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { counter: true, patientId: patient }));
  await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), invoice2, [{ itemId: item!, quantity: 2 }]));
  const line2 = (await env.owner.query(`select id from invoice_lines where invoice_id = $1`, [invoice2])).rows[0].id as string;
  // 0356: a paid sale of B whose method may be corrected, one of them asked already
  const paySale = async () => {
    const { invoiceId } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { counter: true, patientId: patient }));
    await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: item!, quantity: 1 }]));
    await as(env, t, b, "fo_cashier", (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: 10_000, cashTendered: 10_000 }]));
    return (await env.owner.query(`select id, receipt_id from payments where invoice_id = $1`, [invoiceId])).rows[0] as { id: string; receipt_id: string };
  };
  const slip = await paySale();
  const asked = await paySale();
  await as(env, t, b, "fo_cashier", (db) => correctMethod(db, k(), asked.id, { method: "transfer", reason: "Salah tekan B" }));
  const correction = (await as(env, t, b, "fo_cashier", (db) => correctionSheet(db, asked.receipt_id))).payments[0].corrections[0].approval_id;
  // An open receivable of B on a visit (the owner pool; guards allow the insert shapes).
  const fo = (await env.owner.query(`select s.id from staff s join staff_roles r on r.staff_id = s.id where s.tenant_id = $1 and r.role = 'fo_cashier' limit 1`, [t])).rows[0].id;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b, patient, fo])).rows[0].id as string;
  const receivable = (await env.owner.query(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as)
    values ($1, $2, $3, $4, 40000, $5, $6, 'fo_cashier') returning id`, [t, b, patient, visit, `rc-${k()}`, fo])).rows[0].id as string;
  // A second open receivable for the owner's write-off (the first carries the FO's pending request in the attempts).
  const receivable2 = (await env.owner.query(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as)
    values ($1, $2, $3, $4, 20000, $5, $6, 'fo_cashier') returning id`, [t, b, patient, visit, `rc-${k()}`, fo])).rows[0].id as string;
  // A visit of B with a delivered unpaid remainder to convert: the visit tagihan for the product, issued unpaid, and its
  // line marked delivered by a handed dispensing on the owner pool (line-linked; the real visit path needs a selection or a
  // prescription and the pharmacist's prepare/hand-over chain).
  // (another patient of B: one open visit per patient)
  const id2 = crypto.randomUUID().replace(/-/g, "");
  const patient2 = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $3, '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t, b, `${name} Kedua`, `v1.1.${id2}.${id2}.${id2}`, (id2 + id2).slice(0, 43)])).rows[0].id as string;
  const visit2 = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b, patient2, fo])).rows[0].id as string;
  const { invoiceId: vinv } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { patientId: patient2, visitId: visit2 }));
  await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), vinv, [{ itemId: item!, quantity: 1 }]));
  const vline = (await env.owner.query(`select id from invoice_lines where invoice_id = $1`, [vinv])).rows[0].id as string;
  const si = (await env.owner.query(`select id from stock_items where tenant_id = $1 and catalog_item_id = $2`, [t, item])).rows[0].id as string;
  const ph = (await env.owner.query(`select s.id from staff s join staff_roles r on r.staff_id = s.id where s.tenant_id = $1 and r.role = 'pharmacist' limit 1`, [t])).rows[0].id;
  await env.owner.query(`alter table dispensings disable trigger dispensings_guard`);
  try {
    const depot = (await env.owner.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [t, b])).rows[0].id as string;
    await env.owner.query(`insert into dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, stock_item_id, quantity, state,
                             prepared_at, prepared_by, prepare_key, depot_id, handed_at, handed_by, hand_key, checks)
      values ($1, $2, null, $3, $4, $5, 1, 'handed', now(), $6, $7, $8, now(), $6, $9, '{}'::jsonb)`, [t, b, patient2, vline, si, ph, `pk-${k()}`, depot, `hk-${k()}`]);
  } finally {
    await env.owner.query(`alter table dispensings enable always trigger dispensings_guard`);
  }
  for (const x of [name, invoice, invoice2, line, line2, cash.refund_id, cash2.refund_id, paid.refund_id, receivable, receivable2, visit, visit2, slip.id, asked.id, correction]) env.victimSecret(x);
  const r = { name, patient, invoice, line, line2, invoice2, cashRefund: cash.refund_id, cashRefund2: cash2.refund_id, paidRefund: paid.refund_id, receivable, receivable2, visit, visit2, slip, correction };
  latest.set(t, r);
  return r;
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const missing = (e: unknown) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const route = (id: string, expect: "filtered" | "not-found", m: (env: IsolationEnv) => string, run: (env: IsolationEnv, v: Seed) => Promise<{ status: number; body: unknown }>) =>
  ({ kind: "route" as const, id, expect, marker: m, async run(env: IsolationEnv) { const v = await victim(env); return run(env, v) as never; } });
// The detail pages read through piutang_get; the caller's list never holds B's row (a missing row is a 404).
const pick = (list: { id: string }[], id: string) => (list.find((x) => x.id === id) ? { status: 200, body: list.find((x) => x.id === id) } : { status: 404, body: null });

export default defineCases(
  // the list beside a record (parallel slot) reads the same as the page
  ...["/piutang", "/piutang/@daftar", "/piutang/@daftar#default"].map((id) => route(id, "filtered", marker, (env) => asMine(env, "owner", async (db) => ok({ ...(await piutang(db as never, null)), list: await refundList(db as never), toPay: await refundsToPay(db as never, null) })))),
  route("/piutang/[receivableId]", "not-found", marker, (env, v) => asMine(env, "fo_cashier", (db) => piutang(db as never, null).then((d) => pick(d.receivables, v.receivable)))),
  route("/piutang/refund/baru", "filtered", marker, async (env, v) => ok({
    newest: await asMine(env, "fo_cashier", (db) => refundPicks(db as never)), found: await asMine(env, "fo_cashier", (db) => refundPicks(db as never, v.name)) })),
  route("/piutang/refund/[refundId]", "not-found", marker, (env, v) => asMine(env, "owner", (db) => refundDetail(db as never, v.cashRefund)).then(ok, missing)),
  route("/kasir/struk/[receiptId]/koreksi", "not-found", (env) => latest.get(env.victim.tenantId)?.slip.id ?? "", (env, v) => asMine(env, "fo_cashier", (db) => correctionSheet(db as never, v.slip.receipt_id)).then(ok, missing)),
  // MF-1: the same sheet decides what may be cancelled
  route("/kasir/struk/[receiptId]/batal", "not-found", (env) => latest.get(env.victim.tenantId)?.slip.id ?? "", (env, v) => asMine(env, "fo_cashier", (db) => correctionSheet(db as never, v.slip.receipt_id)).then(ok, missing)),
  {
    kind: "action",
    id: "app/(app)/kasir/struk/[receiptId]/batal/actions",
    marker: (env) => latest.get(env.victim.tenantId)?.slip.id ?? "",
    async run(env) {
      const v = await victim(env);
      const attempts = {
        ask: await outcome(asMine(env, "fo_cashier", (db) => cancelPayment(db as never, crypto.randomUUID(), v.slip.receipt_id, "Coba lintas"))),
        withdraw: await outcome(asMine(env, "fo_cashier", (db) => cancelApproval(db as never, v.correction))),
      };
      const read = await asMine(env, "fo_cashier", (db) => correctionSheet(db as never, v.slip.receipt_id)).then((x) => x.payments[0]?.id ?? null, () => null);
      return { attempts, body: { ...attempts, read } };
    },
  },
  // 0249: Batalkan Item and Cairkan Saldo
  route("/kasir/[invoiceId]/batalkan-item", "not-found", marker, (env, v) => asMine(env, "fo_cashier", (db) => refundOptions(db as never, v.invoice2)).then(ok, missing)),
  route("/kasir/paket-saldo/[patientId]/cairkan", "not-found", marker, (env, v) => asMine(env, "fo_cashier", (db) => payoutOptions(db as never, v.patient)).then(ok, missing)),
  {
    kind: "action",
    id: "app/(app)/piutang/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const k = () => crypto.randomUUID();
      const attempts = {
        options: await outcome(asMine(env, "fo_cashier", (db) => refundOptions(db as never, v.invoice))),
        source: await outcome(asMine(env, "owner", (db) => receivableSource(db as never, v.receivable))), // 0659
        refundOwner: await outcome(asMine(env, "owner", (db) => requestRefund(db as never, k(), v.line, { amount: 1_000, reason: "Coba lintas owner" }))), // paid at once; the next one waits
        refund: await outcome(asMine(env, "fo_cashier", (db) => requestRefund(db as never, k(), v.line, { amount: 1_000, reason: "Coba lintas" }))),
        pay: await outcome(asMine(env, "fo_cashier", (db) => payRefund(db as never, k(), v.cashRefund, "cash"))),
        takeOff: await outcome(asMine(env, "fo_cashier", (db) => takeOffLine(db as never, k(), v.line2, { quantity: 1, cause: "patient", reason: "Coba lintas" }))),
        payout: await outcome(asMine(env, "fo_cashier", (db) => requestPayout(db as never, k(), v.patient, null, { amount: 1_000, cause: "patient", reason: "Coba lintas" }))),
        withdraw: await outcome(asMine(env, "fo_cashier", (db) => withdrawRefund(db as never, k(), v.cashRefund2))),
        convert: await outcome(asMine(env, "fo_cashier", (db) => convertToReceivable(db as never, k(), v.visit2))),
        collect: await outcome(asMine(env, "fo_cashier", (db) => collectReceivable(db as never, k(), v.receivable, { method: "cash", amount: 1_000, cashTendered: 1_000 }))),
        writeOffRequest: await outcome(asMine(env, "fo_cashier", (db) => requestWriteOff(db as never, k(), v.receivable, "Coba lintas"))),
        writeOff: await outcome(asMine(env, "owner", (db) => writeOffAsOwner(db as never, k(), v.receivable2, "Coba hapus buku lintas"))),
      };
      const read = await asMine(env, "owner", (db) => piutang(db as never, null).then((d) => d.receivables.find((x) => x.id === v.receivable)?.patient.name ?? null)).catch(() => null);
      // findRefundsAction: B's patient by name
      const found = await asMine(env, "owner", (db) => refundList(db as never, { query: v.name })).then((l) => l.rows);
      return { attempts, body: { ...attempts, read, found } };
    },
  },
  {
    kind: "action",
    id: "app/(app)/kasir/struk/[receiptId]/koreksi/actions",
    marker: (env) => latest.get(env.victim.tenantId)?.slip.id ?? "",
    async run(env) {
      const v = await victim(env);
      const attempts = {
        correct: await outcome(asMine(env, "fo_cashier", (db) => correctMethod(db as never, crypto.randomUUID(), v.slip.id, { method: "transfer", reason: "Coba lintas" }))),
        withdraw: await outcome(asMine(env, "fo_cashier", (db) => cancelApproval(db as never, v.correction))),
      };
      const read = await asMine(env, "fo_cashier", (db) => correctionSheet(db as never, v.slip.receipt_id)).then((x) => x.payments[0]?.id ?? null, () => null);
      return { attempts, body: { ...attempts, read } };
    },
  },
);
