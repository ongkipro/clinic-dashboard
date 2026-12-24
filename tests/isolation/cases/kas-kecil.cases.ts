// Kas Kecil, its bank slip and Saldo Bank (P13, 0273): in B a started petty cash with a fill and a move back to the bank (with its slip), and a bank account
// with a balance; then the caller's own finance, owner and manager run the same readers and commands: B's rows are absent, B's ids and branch are not found,
// nothing of B is written. As B's staff (positive control) everything succeeds. Synthetic data (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { bankCompare, closeBankAccount, saveBankAccount, saveBankBalance, settlementDesk } from "../../../src/modules/accounting/cash/bank";
import { countPettyCash, moveReceipt, pettyCash, recordMove, reverseMove } from "../../../src/modules/accounting/cash/cash";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, expectLive, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type CaseRole = "owner" | "finance" | "manager";
const accOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.kas273.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Kas ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role === "manager") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(k, acc);
  return acc;
}
async function as<T>(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = await member(env, tenantId, branchId, role);
  const ctx = await resolveContext(env.app, acc, { tenantId, actingRole: role, activeBranchId: role === "manager" ? branchId : undefined });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const lastMonth = () => { const [y, m] = today().split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };
const slip = (seed: number) => {
  const b = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.alloc(64, 1)]);
  b.writeUInt32BE(seed, 40);
  return b;
};
type Seed = { move: string; fill: string; account: string; reference: string; accountName: string };
const latest = new Map<string, Seed>();
let runs = 0;
async function victim(env: IsolationEnv): Promise<Seed> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const k = () => crypto.randomUUID();
  const n = ++runs;
  const fin = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "finance", fn);
  const at = (await fin((db) => pettyCash(db, { branchId: b, from: today(), to: today() }))).branches[0];
  if (!at.start) await fin((db) => countPettyCash(db, k(), b, { counted: 500_000, start: true }));
  const reference = `SLIP-RAHASIA-${t.slice(0, 8)}-${n}`;
  const fill = (await fin((db) => recordMove(db, k(), b, { kind: "fill", amount: 90_000 + n, date: today(), note: `isi rahasia ${n}` }))).moveId;
  const move = (await fin((db) => recordMove(db, k(), b, { kind: "return", amount: 10_000 + n, date: today(), reference, receipt: { fileName: "slip-b.png", content: slip(n) } }))).moveId;
  const accountName = `Rekening Rahasia ${t.slice(0, 8)} ${n}`;
  const account = (await fin((db) => saveBankAccount(db, k(), { name: accountName, last4: String(1000 + n) }))).accountId;
  await fin((db) => saveBankBalance(db, k(), { accountId: account, month: lastMonth(), balance: 7_000_000 + n }));
  for (const x of [reference, fill, move, account, accountName]) env.victimSecret(x);
  const r = { move, fill, account, reference, accountName };
  latest.set(t, r);
  return r;
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const of = (key: keyof Seed) => (env: IsolationEnv) => latest.get(env.victim.tenantId)?.[key] ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const notFound = (e: unknown) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e));
const route = (id: string, expect: "filtered" | "not-found", marker: (env: IsolationEnv) => string, run: (env: IsolationEnv, v: Seed) => Promise<{ status: number; body: unknown }>) =>
  ({ kind: "route" as const, id, expect, marker, async run(env: IsolationEnv) { const v = await victim(env); return run(env, v) as never; } });

export default defineCases(
  route("/keuangan/kas-kecil", "filtered", of("reference"), async (env) => {
    const o = { branchId: null, from: today(), to: today() };
    return ok({ finance: await asMine(env, "finance", (db) => pettyCash(db, o)), owner: await asMine(env, "owner", (db) => pettyCash(db, o)), manager: await asMine(env, "manager", (db) => pettyCash(db, o)) });
  }),
  route("/keuangan/kas-kecil/slip/[id]#route", "not-found", of("move"), (env, v) => asMine(env, "owner", (db) => moveReceipt(db, v.move)
    .then((f) => (f ? { status: 200, body: { move: v.move, size: f.content.length } } : { status: 404, body: null }), notFound))),
  route("/keuangan/rekon/bank", "filtered", of("accountName"), async (env) =>
    ok({ finance: await asMine(env, "finance", (db) => bankCompare(db, lastMonth())), owner: await asMine(env, "owner", (db) => bankCompare(db, lastMonth())) })),
  {
    kind: "action",
    id: "app/(app)/keuangan/kas-kecil/actions",
    marker: of("fill"),
    async run(env) {
      const v = await victim(env);
      const k = () => crypto.randomUUID();
      await expectLive(env, "B's petty-cash fill", `exists (select 1 from cash_moves where id = $1)`, [v.fill]);
      const attempts = {
        move: await outcome(asMine(env, "finance", (db) => recordMove(db, k(), env.victim.branchId, { kind: "fill", amount: 1_000, date: today() }))),
        reverse: await outcome(asMine(env, "finance", (db) => reverseMove(db, k(), v.fill, "Coba lintas klinik"))),
        count: await outcome(asMine(env, "finance", (db) => countPettyCash(db, k(), env.victim.branchId, { counted: 1, reason: "Coba lintas klinik" }))),
        desk: await outcome(asMine(env, "finance", (db) => settlementDesk(db, { from: today(), to: today(), branchId: env.victim.branchId }))),
      };
      const read = await asMine(env, "owner", (db) => pettyCash(db, { branchId: null, from: today(), to: today() }).then((d) => d.moves.find((x) => x.id === v.fill)?.id ?? null));
      return { attempts, body: { ...attempts, read } };
    },
  },
  {
    kind: "action",
    id: "app/(app)/keuangan/rekon/bank/actions",
    marker: of("account"),
    async run(env) {
      const v = await victim(env);
      const k = () => crypto.randomUUID();
      await expectLive(env, "B's bank account", `exists (select 1 from bank_accounts where id = $1 and closed_at is null)`, [v.account]);
      const attempts = {
        balance: await outcome(asMine(env, "finance", (db) => saveBankBalance(db, k(), { accountId: v.account, month: lastMonth(), balance: 1, note: "Coba lintas klinik" }))),
        close: await outcome(asMine(env, "finance", (db) => closeBankAccount(db, k(), v.account))),
      };
      const read = await asMine(env, "owner", (db) => bankCompare(db, lastMonth()).then((d) => d.accounts.find((x) => x.id === v.account)?.id ?? null));
      return { attempts, body: { ...attempts, read } };
    },
  },
);
