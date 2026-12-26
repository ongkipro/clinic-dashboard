// Rekap Bayaran (PF-2, 0500): the month, one person, the rates, the pay page, the CSV, the slip and Bayaran Saya. Each run seeds in B a rate and a typed bonus whose
// reason is B's secret in a new past month, sends and pays that sheet, and types one more in the month after it. As A's owner and finance: B's sheet, slip, person and
// batch are not found, the own month holds nothing of B, and every write on B's rows is refused. As B's staff (positive control) everything succeeds. Synthetic data.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { addItem, myPay, payMonth, payPerson, payRates, paySheet, paySlip, sendSheet, setRate, voidItem } from "../../../src/modules/pay/pay";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, type IsolationCase, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type Db = never;
type Who = "owner" | "finance";
let runs = 0;
const members = new Map<string, { account: string; staff: string }>();
async function member(env: IsolationEnv, tenantId: string, role: Who) {
  const k = `${tenantId}:${role}`;
  const known = members.get(k);
  if (known) return known;
  const account = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`${role}.bayar.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: account, displayName: `Staf Bayaran Rahasia ${role} ${tenantId}` });
  const c = await env.owner.connect();
  try { await assignRole(c, { tenantId, staffId, role }); } finally { c.release(); }
  const m = { account, staff: staffId };
  members.set(k, m);
  return m;
}
async function as<T>(env: IsolationEnv, tenantId: string, role: Who, fn: (db: Db) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const ctx = await resolveContext(env.app, (await member(env, tenantId, role)).account, { tenantId, actingRole: role });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const key = () => crypto.randomUUID();
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const found = (p: Promise<unknown>) => p.then((x) => ({ status: 200, body: plain(x) }), (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e)));

// A sheet of a month may only be sent while no earlier one waits; the month of a run is the last one, and what the run before paid keeps its items paid.
const M1 = (() => { const d = new Date(Date.now() + 7 * 3_600_000); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7); })();
const M0 = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 7);

type Victim = { staff: string; item: string; reason: string; sheet: string; slipReason: string; approved?: string };
const paid = new Map<string, { sheet: string; slipReason: string }>();
const latest = new Map<string, Victim>();
async function victim(env: IsolationEnv): Promise<Victim> {
  const { tenantId: t, branchId: b } = env.victim;
  const { staff } = await member(env, t, "owner");
  const n = ++runs;
  let done = paid.get(t);
  if (!done) {
    const slipReason = `Bonus rahasia lunas ${t.slice(0, 8)}`;
    await as(env, t, "finance", (db) => addItem(db, key(), { period: M1, staffId: staff, branchId: b, kind: "bonus", amount: 250_000, reason: slipReason }));
    // the owner's own money is decided by the owner here too: the asker is finance
    const { seen } = await as(env, t, "finance", (db) => payMonth(db, M1));
    await as(env, t, "finance", (db) => sendSheet(db, key(), M1, seen));
    const waiting = await as(env, t, "finance", (db) => payMonth(db, M1));
    await as(env, t, "owner", (db) => decideApproval(db, waiting.approval_id!, true));
    await as(env, t, "finance", (db) => paySheet(db, key(), waiting.id!, "transfer"));
    done = { sheet: waiting.id!, slipReason };
    paid.set(t, done);
  }
  const reason = `Alasan rahasia bayaran ${t.slice(0, 8)} ${n}`;
  await as(env, t, "owner", (db) => setRate(db, key(), { staffIds: [staff], amount: 100_000 + n, basis: "plus", from: `${M0}-01` }));
  const item = await as(env, t, "finance", (db) => addItem(db, key(), { period: M0, staffId: staff, branchId: b, kind: "bonus", amount: 10_000 + n, reason }));
  for (const x of [staff, item, reason, done.sheet, done.slipReason, `Staf Bayaran Rahasia owner ${t}`]) env.victimSecret(x);
  const v = { staff, item, reason, ...done };
  latest.set(t, v);
  return v;
}
const v = (env: IsolationEnv) => latest.get(env.victim.tenantId);
const name = (env: IsolationEnv) => `Staf Bayaran Rahasia owner ${env.victim.tenantId}`;

const filtered = (id: string, read: (db: Db) => Promise<unknown>, marker = name): IsolationCase => ({
  kind: "route", id, expect: "filtered", marker,
  async run(env) { await victim(env); return { status: 200, body: plain(await as(env, env.actor.tenantId, "owner", read)) }; },
});
const slip = (id: string): IsolationCase => ({
  kind: "route", id, expect: "not-found", marker: (env) => v(env)?.slipReason ?? "",
  async run(env) { const x = await victim(env); return found(as(env, env.actor.tenantId, "owner", (db) => paySlip(db, x.sheet, x.staff))); },
});

export default defineCases(
  filtered("/staf/bayaran", (db) => payMonth(db, M0)),
  filtered("/staf/bayaran/ekspor#route", (db) => payMonth(db, M0)),
  filtered("/staf/bayaran/bayar", (db) => payMonth(db, M1)),
  filtered("/staf/bayaran/tarif", (db) => payRates(db)),
  slip("/staf/bayaran/slip/[sheet]/[staf]"),
  slip("/saya/bayaran/[sheet]"),
  filtered("/saya/bayaran", (db) => myPay(db), (env) => v(env)?.sheet ?? ""),
  {
    kind: "action", id: "app/(app)/staf/bayaran/actions", marker: (env) => v(env)?.item ?? "",
    async run(env) {
      const x = await victim(env);
      const me = env.actor.tenantId;
      const b = env.victim.branchId;
      const fin = <T>(fn: (db: Db) => Promise<T>) => outcome(as(env, me, "finance", fn));
      const read = await fin((db) => payPerson(db, M0, x.staff));
      const rate = await fin((db) => setRate(db, key(), { staffIds: [x.staff], amount: 5_000, basis: "higher", from: `${M0}-02` }));
      const add = await fin((db) => addItem(db, key(), { period: M0, staffId: x.staff, branchId: b, kind: "addition", amount: 1_000, reason: "Uji isolasi" }));
      const undo = await fin((db) => voidItem(db, key(), x.item));
      return { attempts: { read, rate, add, undo }, body: { read, rate, add, undo, item: undo === "done" ? x.item : null } };
    },
  },
);
