// Mulai Buku Resmi (0261) and Produk Belum Ditagih (0256), both under Jurnal & Buku Besar: the two page readers and their actions. Each run seeds in B
// an opening entry with a unique cash figure and note, and a product handed over without a bill; then runs as the caller's own owner and finance: B's
// figures, note, draft and hand-over are absent, and a command that names B's rows is refused and writes nothing in B. Synthetic data.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { handoverList as openHandovers, postManual, settleHandover } from "../../../src/modules/accounting/ledger/ledger";
import { activateLedger, ledgerStart, saveOpening } from "../../../src/modules/accounting/start/start";
import { publish } from "../../../src/modules/catalog/catalog";
import { receiveStock, saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { CHECKS, type Check, confirmSelection, prepareDispensing } from "../../../src/modules/pharmacy/pharmacy";
import { handOver } from "../../support/hand-over";
import { queuedBeforeGate } from "../../support/product-gate";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type CaseRole = "owner" | "finance" | "pharmacist" | "fo_cashier";
const accOf = new Map<string, { acc: string; staffId: string }>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole) {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.gl261.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Mulai Buku ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role === "pharmacist" || role === "fo_cashier") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(k, { acc, staffId });
  return { acc, staffId };
}
async function as<T>(env: IsolationEnv, t: { tenantId: string; branchId: string }, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t.tenantId]);
  const { acc } = await member(env, t.tenantId, t.branchId, role);
  const ctx = await resolveContext(env.app, acc, { tenantId: t.tenantId, actingRole: role, activeBranchId: role === "pharmacist" || role === "fo_cashier" ? t.branchId : undefined });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor, role, fn);
const key = () => crypto.randomUUID();
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const start = () => `${today().slice(0, 8)}01`;
const ALL = Object.fromEntries(CHECKS.map((c) => [c, true])) as Record<Check, boolean>;
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

let runs = 0;
const notes = new Map<string, string>();
async function openingVictim(env: IsolationEnv) {
  const n = ++runs;
  const note = `Saldo rahasia ${env.victim.tenantId.slice(0, 8)} ${n}`;
  const amount = 918_273_000 + n;
  const { draftId } = await as(env, env.victim, "finance", (db) => saveOpening(db, key(), { startsOn: start(), source: note, lines: [{ account: "bank", branchId: env.victim.branchId, amount }] }));
  for (const x of [note, draftId, String(amount)]) env.victimSecret(x);
  notes.set(env.victim.tenantId, note);
  return { draftId, note };
}
const products = new Map<string, { version: string; name: string }>();
async function handoverVictim(env: IsolationEnv) {
  const v = env.victim;
  let p = products.get(v.tenantId);
  if (!p) {
    const name = `Serum Tanpa Tagihan ${v.tenantId.slice(0, 8)}`;
    const c = await as(env, v, "owner", (db) => publish(db, { kind: "product", code: `HB-${v.tenantId.slice(0, 6).toUpperCase()}` }, { name, tax_category: "exempt_medical", tax_basis: "Barang", normal_price: 1 } as never, "Produk"));
    const item = (await as(env, v, "pharmacist", (db) => saveItem(db, key(), null, { catalogItemId: c.itemId, unit: "btl", storage: "ruang", highValue: false, active: true }))).itemId;
    await as(env, v, "pharmacist", (db) => receiveStock(db, key(), null, { itemId: item, batchNo: "HB-1", expiry: "2099-01-01", quantity: "1000", reason: "stok_awal" }));
    p = { version: c.versionId, name };
    products.set(v.tenantId, p);
  }
  const { staffId } = await member(env, v.tenantId, v.branchId, "fo_cashier");
  const id = key().replace(/-/g, "");
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Mulai Buku', '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
    [v.tenantId, v.branchId, staffId, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [v.tenantId, v.branchId, patient, staffId])).rows[0].id as string;
  await as(env, v, "fo_cashier", (db) => confirmSelection(db, key(), visit, { items: [{ catalogVersionId: p.version, quantity: "0.5" }] }));
  const d = (await env.owner.query(`select id from dispensings where visit_id = $1`, [visit])).rows[0].id as string;
  await queuedBeforeGate(env.owner, d); // handed over before billing: only a row from before 0232
  await as(env, v, "pharmacist", (db) => prepareDispensing(db, key(), d));
  await as(env, v, "pharmacist", (db) => handOver(db, key(), d, { checks: ALL }));
  for (const x of [d, visit, patient]) env.victimSecret(x);
  return d;
}

export default defineCases(
  {
    kind: "route", id: "/keuangan/buku-besar/mulai", expect: "filtered", marker: (env) => notes.get(env.victim.tenantId) ?? "",
    async run(env) {
      await openingVictim(env);
      return ok({ owner: await asMine(env, "owner", (db) => ledgerStart(db)), finance: await asMine(env, "finance", (db) => ledgerStart(db, start())) });
    },
  },
  {
    kind: "action", id: "app/(app)/keuangan/buku-besar/mulai/actions", marker: (env) => notes.get(env.victim.tenantId) ?? "",
    async run(env) {
      const v = await openingVictim(env);
      const mine = env.actor.tenantId === env.victim.tenantId;
      // Another clinic does not find this draft (opening_changed: not its newest). B's own owner does, and stops at what is still missing, the accountant's
      // approval for one: that is B's success here, because this suite starts nobody's books.
      const activate = await asMine(env, "owner", (db) => activateLedger(db, key(), v.draftId)).then(() => "done", (e) => {
        if (!(e instanceof CommandError)) return Promise.reject(e);
        return (e as { reason?: string }).reason === "opening_changed" ? "not_seen" : "done";
      });
      const branch = env.victim.branchId;
      const save = await outcome(asMine(env, "finance", (db) => saveOpening(db, key(), { startsOn: start(), source: "Saldo cabang klinik lain", lines: [{ account: "bank", branchId: branch, amount: 1 }] })));
      const correct = mine ? "done" : await outcome(asMine(env, "finance", (db) => postManual(db, key(), { date: start(), memo: "Koreksi klinik lain", opening: true,
        lines: [{ account: "bank", branchId: branch, debit: 1 }, { account: "opening_balance_equity", branchId: branch, credit: 1 }] })));
      return { attempts: { activate, save, correct }, body: await openingVictimRead(env) };
    },
  },
  {
    kind: "route", id: "/keuangan/buku-besar/penyerahan", expect: "filtered", marker: (env) => products.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      await handoverVictim(env);
      const o = { from: start(), to: today() };
      return ok({ owner: await asMine(env, "owner", (db) => openHandovers(db, o)), finance: await asMine(env, "finance", (db) => openHandovers(db, o)) });
    },
  },
  {
    kind: "action", id: "app/(app)/keuangan/buku-besar/penyerahan/actions", marker: (env) => products.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const d = await handoverVictim(env);
      const settle = await outcome(asMine(env, "finance", (db) => settleHandover(db, key(), { dispensingId: d, cause: "partial_unit", note: "Setengah isi kemasan" })));
      return { attempts: { settle }, body: JSON.parse(JSON.stringify(await asMine(env, "finance", (db) => openHandovers(db, { from: start(), to: today() })))) };
    },
  },
);
async function openingVictimRead(env: IsolationEnv) {
  // after the attempts the newest draft of B may be the control's own; seed the note once more so that the control shows it
  await openingVictim(env);
  return JSON.parse(JSON.stringify(await asMine(env, "owner", (db) => ledgerStart(db))));
}
