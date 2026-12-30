// UX-26 Persetujuan (PR-44): the inbox, the detail and Setujui/Tolak. The pages render
// listInbox / inboxDetail in the caller's active context and the action calls
// decideApproval. Each case seeds a waiting approval in B, then runs as A's owner: B's
// approval is never listed or counted, its detail and the record behind it are not found, and deciding it is not found.
// The waiting request of the read cases has a real stock count behind it (item, batch, system and counted quantity).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { cancelApproval, decideApproval, requestApproval } from "../../../src/modules/approvals/approvals";
import { approvalSubject, approvalSubjects, inboxCounts, inboxDetail, listInbox } from "../../../src/modules/approvals/inbox";
import { publish } from "../../../src/modules/catalog/catalog";
import { getCount, receiveStock, recordCount, saveItem, startCount, submitCount } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, expectLive, type IsolationCase, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type Member = { acc: string; staffId: string };
const owners = new Map<string, Member>();
const waiting = new Map<string, { id: string; reason: string }>(); // `${tenantId}:${use}` -> B's waiting approval

async function member(env: IsolationEnv, tenantId: string, role: "owner" | "pharmacist", branchId?: string): Promise<Member> {
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`${role}.inbox.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `${role} ${tenantId.slice(0, 8)}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (branchId) await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  return { acc, staffId };
}

async function ownerOf(env: IsolationEnv, tenantId: string): Promise<Member> {
  const known = owners.get(tenantId);
  if (known) return known;
  const m = await member(env, tenantId, "owner");
  owners.set(tenantId, m);
  return m;
}

// One approval per surface: the action case decides its own, so the list and detail
// cases never depend on case order.
const pharmacists = new Map<string, Member>();
async function victimApproval(env: IsolationEnv, use: "view" | "decide") {
  const t = env.victim;
  const known = waiting.get(`${t.tenantId}:${use}`);
  // The decide case consumes its approval: each run seeds a fresh one (HYG-010 N-1).
  if (known && use === "view") return known;
  const ph = pharmacists.get(t.tenantId) ?? (await member(env, t.tenantId, "pharmacist", t.branchId));
  pharmacists.set(t.tenantId, ph);
  const ctx = await resolveContext(env.app, ph.acc, { tenantId: t.tenantId, actingRole: "pharmacist", activeBranchId: t.branchId });
  const reason = `Opname rahasia ${use} ${t.tenantId.slice(0, 8)}`;
  const id = use === "decide"
    ? await withTenantContext(env.app, ctx, (db) => requestApproval(db, { type: "stock_adjustment", subjectKind: "stock_count", subjectId: crypto.randomUUID(), reason }))
    : await countedStock(env, ctx, reason);
  const v = { id, reason };
  waiting.set(`${t.tenantId}:${use}`, v);
  env.victimSecret(id);
  env.victimSecret(reason);
  return v;
}

// B's item, received and counted short above the threshold, so the count waits for approval.
async function countedStock(env: IsolationEnv, ph: Awaited<ReturnType<typeof resolveContext>>, reason: string): Promise<string> {
  const { tenantId } = env.victim;
  const name = `Serum Rahasia ${tenantId.slice(0, 8)}`;
  const batchNo = `SRM-${tenantId.slice(0, 8)}`;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const own = await resolveContext(env.app, (await ownerOf(env, tenantId)).acc, { tenantId, actingRole: "owner" });
  const catalogItemId = (await withTenantContext(env.app, own, (db) =>
    publish(db, { kind: "product", code: `SRM-${tenantId.slice(0, 4).toUpperCase()}` }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Produk uji isolasi"))).itemId;
  const as = <T>(fn: (db: never) => Promise<T>) => withTenantContext(env.app, ph, (db) => fn(db as never));
  const key = () => crypto.randomUUID();
  const { itemId } = await as((db) => saveItem(db, key(), null, { catalogItemId, unit: "btl", storage: "ruang", highValue: false, active: true }));
  await as((db) => receiveStock(db, key(), null, { itemId, batchNo, expiry: new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10), quantity: "100", reason: "stok_awal" }));
  const { countId } = await as((db) => startCount(db, key(), true, [itemId]));
  const line = (await as((db) => getCount(db, countId))).lines[0].id;
  await as((db) => recordCount(db, key(), countId, line, "40"));
  const { state } = await as((db) => submitCount(db, key(), countId, reason));
  if (state !== "pending_approval") throw new Error(`the seeded count is ${state}`);
  for (const s of [name, batchNo, itemId, countId]) env.victimSecret(s);
  return (await env.owner.query(`select approval_id from stock_counts where id = $1`, [countId])).rows[0].approval_id as string;
}

async function asOwner<T>(env: IsolationEnv, fn: (db: never, me: Member) => Promise<T>): Promise<T> {
  const me = await ownerOf(env, env.actor.tenantId);
  const ctx = await resolveContext(env.app, me.acc, { tenantId: env.actor.tenantId, actingRole: "owner" });
  return withTenantContext(env.app, ctx, (db) => fn(db as never, me));
}

const refused = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

export default defineCases(
  // The list is a slot of its own beside the open request (list-record.tsx): @daftar on the list's address, its default on a request's.
  ...["/persetujuan", "/persetujuan/@daftar", "/persetujuan/@daftar#default"].map((id): IsolationCase => ({
    kind: "route",
    id,
    expect: "filtered",
    marker: (env) => waiting.get(`${env.victim.tenantId}:view`)?.reason ?? "",
    async run(env) {
      const v = await victimApproval(env, "view");
      // as persetujuan/data.ts builds the page: the rows, what each asks for, and the counts of the type filter; B's id is asked for too
      const body = await asOwner(env, async (db) => ({
        rows: (await listInbox(db, "owner")).rows.map((r) => [r.id, r.reason ?? ""]),
        subjects: [...(await approvalSubjects(db, [v.id])).values()],
        counts: await inboxCounts(db, "owner"),
      }));
      return { status: 200, body: body as never };
    },
  })),
  {
    kind: "route",
    id: "/persetujuan/[id]",
    expect: "not-found",
    marker: (env) => waiting.get(`${env.victim.tenantId}:view`)?.reason ?? "",
    async run(env) {
      const v = await victimApproval(env, "view");
      const d = await asOwner(env, (db, me) => inboxDetail(db, { staffId: me.staffId, role: "owner" }, v.id));
      const subject = await asOwner(env, (db) => approvalSubject(db, v.id)); // 0196: the record behind it
      return d || subject ? { status: 200, body: { id: d?.id ?? null, reason: d?.reason ?? null, subject: subject as never } } : { status: 404, body: null };
    },
  },
  {
    kind: "action",
    id: "app/(app)/persetujuan/actions",
    marker: (env) => waiting.get(`${env.victim.tenantId}:decide`)?.id ?? "",
    async run(env) {
      const v = await victimApproval(env, "decide");
      // The positive control runs this as B's own owner: the decision succeeds and names B's
      // approval; as A's owner it is refused (not found) on a fresh, still-waiting approval.
      await expectLive(env, "B's approval", `exists (select 1 from approvals where id = $1 and state = 'pending')`, [v.id]);
      const decide = await asOwner(env, (db) => refused(decideApproval(db, v.id, false, "Ditolak uji")));
      const body: Record<string, string> = decide === "done" ? { decided: v.id } : { refused: decide };
      return { attempts: { decide }, body };
    },
  },
  {
    kind: "action",
    id: "app/(app)/kasir/request-actions",
    marker: (env) => waiting.get(`${env.victim.tenantId}:decide`)?.id ?? "",
    async run(env) {
      const v = await victimApproval(env, "decide");
      await expectLive(env, "B's approval", `exists (select 1 from approvals where id = $1 and state = 'pending')`, [v.id]);
      // Tarik Permintaan: only who asked may take it back. The positive control is B's requester; A's owner finds nothing.
      const me = env.actor.tenantId === env.victim.tenantId ? pharmacists.get(env.victim.tenantId)! : null;
      const withdraw = me
        ? await withTenantContext(env.app, await resolveContext(env.app, me.acc, { tenantId: env.victim.tenantId, actingRole: "pharmacist", activeBranchId: env.victim.branchId }), (db) => refused(cancelApproval(db, v.id)))
        : await asOwner(env, (db) => refused(cancelApproval(db, v.id)));
      const body: Record<string, string> = withdraw === "done" ? { withdrawn: v.id } : { refused: withdraw };
      return { attempts: { withdraw }, body };
    },
  },
);
