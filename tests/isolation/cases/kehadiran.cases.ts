// Kehadiran (PF-1, 0480): the day, the month and its CSV, the own hours, and the screen with the code. Each run seeds in B a corrected stay of B's owner whose
// reason is B's secret, and a paired screen. As A's owner: B's branch is not found, the own month holds only A's, B's code records nothing, and correcting, pairing
// and revoking at B are refused. As B's owner (positive control) every attempt succeeds. Synthetic data.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { attendanceList, correctAttendance, markAttendance, myAttendance, pairScreen, revokeScreen, screenFeed } from "../../../src/modules/attendance/attendance";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, type IsolationCase, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type Db = never;
let runs = 0;
const owners = new Map<string, { account: string; staff: string }>();
async function member(env: IsolationEnv, tenantId: string, mail: string) {
  const account = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [mail])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: account, displayName: "owner kehadiran" });
  const c = await env.owner.connect();
  try { await assignRole(c, { tenantId, staffId, role: "owner" }); } finally { c.release(); }
  return { account, staff: staffId };
}
async function ownerOf(env: IsolationEnv, tenantId: string) {
  const known = owners.get(tenantId);
  if (known) return known;
  const o = await member(env, tenantId, `owner.hadir.${tenantId}@klinik-sintetis.test`);
  owners.set(tenantId, o);
  return o;
}
async function as<T>(env: IsolationEnv, tenantId: string, fn: (db: Db) => Promise<T>, account?: string): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const branch = env.victim.tenantId === tenantId ? env.victim.branchId : env.actor.branchId;
  const ctx = await resolveContext(env.app, account ?? (await ownerOf(env, tenantId)).account, { tenantId, actingRole: "owner", activeBranchId: branch });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const day = (n: number) => new Date(Date.now() + 7 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const hh = (n: number) => `09:${String(n % 60).padStart(2, "0")}`;

type Victim = { stay: string; staff: string; reason: string; screen: string; token: string };
const latest = new Map<string, Victim>();
async function victim(env: IsolationEnv): Promise<Victim> {
  const { tenantId: t, branchId: b } = env.victim;
  const { staff } = await ownerOf(env, t);
  const n = ++runs;
  const reason = `Alasan rahasia ${t.slice(0, 8)} ${n}`;
  const old = latest.get(t)?.stay ?? null; // one stay a day: the next run corrects it again
  const { id: stay } = await as(env, t, (db) => correctAttendance(db, crypto.randomUUID(), { id: old, branchId: b, staffId: staff, date: day(-1), came: hh(n), left: "17:00", reason }));
  const s = await as(env, t, (db) => pairScreen(db, crypto.randomUUID(), b, `Layar ${n}`));
  for (const x of [stay, staff, reason, s.id]) env.victimSecret(x);
  const v = { stay, staff, reason, screen: s.id, token: s.token! };
  latest.set(t, v);
  return v;
}
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.reason ?? "";
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

export default defineCases(
  ...["/staf/kehadiran", "/staf/kehadiran/rekap", "/staf/kehadiran/ekspor#route"].map((id): IsolationCase => ({
    kind: "route", id, expect: "not-found", marker,
    async run(env) {
      await victim(env);
      return as(env, env.actor.tenantId, (db) => attendanceList(db, env.victim.branchId, day(-7), day(0)).then((x) => ({ status: 200, body: plain(x) }),
        (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e))));
    },
  })),
  {
    kind: "route", id: "/saya/kehadiran", expect: "filtered", marker,
    async run(env) {
      await victim(env);
      return { status: 200, body: plain(await as(env, env.actor.tenantId, (db) => myAttendance(db, day(-7), day(0)))) };
    },
  },
  {
    // The screen answers to the token in its path, outside any tenant context: A holds only its own.
    kind: "route", id: "/layar-kehadiran/[token]", expect: "filtered", marker: (env) => `${env.victim.legalName} Cabang`,
    async run(env) {
      const v = await victim(env);
      const own = env.actor.tenantId === env.victim.tenantId;
      const token = own ? v.token : (await as(env, env.actor.tenantId, (db) => pairScreen(db, crypto.randomUUID(), env.actor.branchId, `Layar aktor ${++runs}`))).token!;
      return { status: 200, body: plain(await screenFeed(env.app, token)) };
    },
  },
  {
    kind: "action", id: "app/(app)/staf/kehadiran/actions", marker: (env) => latest.get(env.victim.tenantId)?.screen ?? "",
    async run(env) {
      const v = await victim(env);
      const me = env.actor.tenantId;
      const correct = await outcome(as(env, me, (db) => correctAttendance(db, crypto.randomUUID(), { id: v.stay, branchId: env.victim.branchId, staffId: v.staff, date: day(-1), came: "08:30", left: "16:45", reason: `Uji isolasi ${++runs}` })));
      const record = await outcome(as(env, me, (db) => correctAttendance(db, crypto.randomUUID(), { id: null, branchId: env.victim.branchId, staffId: v.staff, date: day(-10 - runs), came: "08:30", left: "16:45", reason: "Uji isolasi" })));
      const pair = await outcome(as(env, me, (db) => pairScreen(db, crypto.randomUUID(), env.victim.branchId, `Layar uji ${++runs}`)));
      const revoke = await outcome(as(env, me, (db) => revokeScreen(db, crypto.randomUUID(), v.screen)));
      return { attempts: { correct, record, pair, revoke }, body: { correct, record, pair, revoke, screen: revoke === "done" ? v.screen : null } };
    },
  },
  {
    // B's own code, read from B's screen: only somebody of B records with it. A fresh member each run, so the first press is a Datang.
    kind: "action", id: "app/(app)/saya/kehadiran/actions", marker: (env) => `${env.victim.legalName} Cabang`,
    async run(env) {
      const v = await victim(env);
      const { account } = await member(env, env.actor.tenantId, `hadir.${++runs}.${env.actor.tenantId}@klinik-sintetis.test`);
      const { code } = (await screenFeed(env.app, v.token))!;
      const m = await as(env, env.actor.tenantId, (db) => markAttendance(db, crypto.randomUUID(), "in", code), account);
      const mark = m.ok ? "done" : "refused"; // a wrong code is an answer, not an error (attendance_mark)
      return { attempts: { mark }, body: { mark, branch: m.ok ? m.branch : null } };
    },
  },
);
