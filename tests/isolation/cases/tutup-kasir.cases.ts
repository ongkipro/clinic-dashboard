// Tutup Kasir (UX-15, PR-19, T-085): the list, one shift and the actions. Each run seeds in B a shift of B's FO (opened with a float, one
// cash sale, a short count waiting for approval); then runs as the caller's own FO/cashier, manager and owner: B's shift is absent from
// the lists and not found, every write on it is refused. As B's staff (positive control) everything succeeds. Synthetic data (MIG-2).
import { drawerOptions, floats, handOver, shiftCash, undivided } from "../../../src/modules/accounting/cash/cash";
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { addShiftNote, dayRecap, finishShiftNote, readShiftNotes, shiftHandover } from "../../../src/modules/cashier/shifts/recap";
import { getShift, listShifts, myShift, openShift, submitShiftCount, unbilledVisits } from "../../../src/modules/cashier/shifts/shifts";
import { saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { defineCases, type IsolationEnv } from "../case";
import { asStaff } from "../as-staff";

process.env.DEPLOY_ENV = "local";

type CaseRole = "fo_cashier" | "owner" | "pharmacist" | "manager";
const accOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.tk85.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Tutup Kasir ${role}` });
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

// The drawer's expected cash, read by the test's own connection: whoever counts an open shift is never told it (0197).
const expectedCash = async (env: IsolationEnv, tenantId: string, shiftId: string) =>
  Number((await env.owner.query(`select expected from cash_shift_expected($1, $2) where method = 'cash'`, [tenantId, shiftId])).rows[0].expected);
let runs = 0;
type Seed = { cashier: string; shift: string; open: string };
const latest = new Map<string, Seed>();
const items = new Map<string, string>();
// B's FO has at most one open shift: each run closes the previous open one with a zero-variance count (as B), then opens a fresh shift
// with one sale and a short count waiting (the "pending" target), and a second open shift at the same branch for another FO is not
// possible, so the "open" target is the manager's own open shift.
async function victim(env: IsolationEnv): Promise<Seed> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const k = () => crypto.randomUUID();
  const n = ++runs;
  let item = items.get(t);
  if (!item) {
    item = (await as(env, t, b, "owner", (db) => publish(db, { kind: "product", code: `TK-${t.slice(0, 6).toUpperCase()}` },
      { name: "Produk Rahasia Shift", tax_category: "non_object", tax_basis: "Barang", normal_price: 10_000 } as never, "Produk"))).itemId;
    await as(env, t, b, "pharmacist", (db) => saveItem(db, k(), null, { catalogItemId: item!, unit: "pcs", storage: "ruang", highValue: false, active: true }));
    items.set(t, item);
  }
  // the FO's previous open shift (if any) is closed first; then a shift with one sale and a pending short count
  const mine = await as(env, t, b, "fo_cashier", (db) => myShift(db));
  if (mine && mine.state === "open") {
    const exp = await expectedCash(env, t, mine.id);
    await as(env, t, b, "fo_cashier", (db) => submitShiftCount(db, k(), mine.id, { countedCash: exp }));
  }
  const { shiftId } = await as(env, t, b, "fo_cashier", (db) => openShift(db, k(), { openingFloat: 1_000 + n }));
  const { invoiceId } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { counter: true }));
  await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: item!, quantity: 1 }]));
  await as(env, t, b, "fo_cashier", (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: 10_000, cashTendered: 10_000 }]));
  // B's owner's open shift at B's branch (left by a previous run's positive control) is closed, so Buka Kasir succeeds as B again
  const own = await as(env, t, b, "owner", (db) => myShift(db, b));
  if (own && own.state === "open") {
    const exp = await expectedCash(env, t, own.id);
    await as(env, t, b, "owner", (db) => submitShiftCount(db, k(), own.id, { countedCash: exp }));
  }
  // the manager's own open shift of B (for the attempts on an open shift)
  const mgrShift = await as(env, t, b, "manager", (db) => myShift(db));
  const open = mgrShift?.state === "open" ? mgrShift.id : (await as(env, t, b, "manager", (db) => openShift(db, k(), { openingFloat: 0 }))).shiftId;
  const cashier = (await env.owner.query(`select cashier_id from cash_shifts where id = $1`, [shiftId])).rows[0].cashier_id as string;
  for (const x of [shiftId, open]) env.victimSecret(x);
  const r = { cashier, shift: shiftId, open };
  latest.set(t, r);
  return r;
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.shift ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const notFound = (e: unknown) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e));
const route = (id: string, expect: "filtered" | "not-found", m: (env: IsolationEnv) => string, run: (env: IsolationEnv, v: Seed) => Promise<{ status: number; body: unknown }>) =>
  ({ kind: "route" as const, id, expect, marker: m, async run(env: IsolationEnv) { const v = await victim(env); return run(env, v) as never; } });

export default defineCases(
  route("/kasir/tutup", "filtered", marker, async (env) => {
    const owner = await asMine(env, "owner", (db) => listShifts(db as never));
    const manager = await asMine(env, "manager", (db) => listShifts(db as never));
    const fo = await asMine(env, "fo_cashier", (db) => listShifts(db as never));
    const undividedCash = await asMine(env, "owner", (db) => undivided(db as never, null)); // 0282: the reminder names only the own clinic's shifts
    const left = await asMine(env, "owner", (db) => floats(db as never, null)); // 0677: the floats of Buka Kasir
    return ok({ owner, manager, fo, undividedCash, left });
  }),
  // MF-3: naming B's branch gives nothing; as B's owner its shift stands in the recap
  route("/kasir/rekap", "not-found", marker, (env) => asMine(env, "owner", (db) => dayRecap(db as never, env.victim.branchId).then(ok, notFound))),
  route("/kasir/tutup/[shiftId]", "not-found", marker, (env, v) => asMine(env, "owner", (db) => getShift(db as never, v.shift).then(ok, notFound))),
  {
    kind: "action",
    id: "app/(app)/kasir/tutup/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const k = () => crypto.randomUUID();
      // ordered so each also succeeds as B (positive control): the open shift is counted (zero variance → closed) by B's manager, its
      // own cashier; the pending one is re-counted only after a decision, so the attempt on it is a read through the writer's checks.
      const note = await as(env, env.victim.tenantId, env.victim.branchId, "fo_cashier", (db) => addShiftNote(db, k(), null, { body: "Catatan rahasia shift" }));
      const attempts = {
        // MF-3: a note at B's branch, B's note read and finished
        note: await outcome(asMine(env, "owner", (db) => addShiftNote(db as never, k(), env.victim.branchId, { body: "Catatan dari luar" }))),
        handover: await outcome(asMine(env, "owner", (db) => shiftHandover(db as never, env.victim.branchId))),
        readNote: await outcome(asMine(env, "owner", (db) => readShiftNotes(db as never, env.victim.branchId, [note]))),
        doneNote: await outcome(asMine(env, "owner", (db) => finishShiftNote(db as never, note))),
        // (the manager's own shift: float 0, no sale)
        countOpen: await outcome(asMine(env, "manager", (db) => submitShiftCount(db as never, k(), v.open, { countedCash: 0, first: true }))),
        // B's counted shift (closed by the line above when run as B) divided by the caller's manager (0273)
        divide: await outcome(asMine(env, "manager", (db) => shiftCash(db as never, v.open).then(() => handOver(db as never, k(), v.open, { toBank: 0, toPetty: 0, receivedBy: null, note: null })))),
        // the finished visits without a tagihan shown at the close (0197): B's shift is not found for the caller
        unbilled: await outcome(asMine(env, "fo_cashier", (db) => unbilledVisits(db as never, v.shift))),
        // Buka Kasir naming B's branch: refused as not found for the caller; as B's owner it opens one at that branch.
        // 0677: which drawers stand open at B's branch
        drawers: await outcome(asMine(env, "owner", (db) => drawerOptions(db as never, { kind: "branch", id: env.victim.branchId }))),
        openOtherBranch: await outcome(asMine(env, "owner", (db) => openShift(db as never, k(), { branchId: env.victim.branchId, openingFloat: 0 }))),
      };
      const read = await asMine(env, "owner", (db) => getShift(db as never, v.shift).then((d) => d.shift.id, () => null));
      return { attempts, body: { ...attempts, read } };
    },
  },
);
