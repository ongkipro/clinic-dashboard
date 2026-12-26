// HYG-AUDIT-49 m3: Batalkan undangan, Cabut Sesi / Cabut Semua Sesi and Tugaskan / Akhiri tugas carry the form's key through runCommand.
// The real actions run against PostgreSQL (only the request layer is replaced): the same key replays the stored answer instead of
// revoking or ending twice; the same key with another body is ERR_IDEMPOTENCY_CONFLICT; n moves after a known answer and stays after an
// unknown outcome (the kasir rule), so the next request gets a fresh key and a retry after a dropped connection replays. Keys are per
// tenant: tenant B with tenant A's key runs its own command, and B can never act on A's staff.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { renderedContext } from "../../src/modules/org/context/context";
import { type ActingContext, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";

const io = vi.hoisted(() => ({ ctx: null as unknown, pool: null as unknown, drop: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => ({ kind: "ok", active: { context: io.ctx, clinic: { tenantId: "t", name: "PT Klinik Sintetis" } } }),
  appPool: async () => {
    if (io.drop) { io.drop = false; throw new Error("Connection terminated unexpectedly"); }
    return io.pool;
  },
}));

const { cancelInviteAction, dutyAction, inviteAction, revokeSessionAction } = await import("../../src/modules/org/staff/actions");

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string };
type P = { acc: string; staffId: string; membershipId: string; tenantId: string };

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'B1', 'Asia/Jakarta')`, [tenantId]);
  return { tenantId };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`k${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId, membershipId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf ${n}` });
  await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  return { acc, staffId, membershipId, tenantId: t.tenantId };
}
async function session(acc: string) {
  await h.admin.query(
    `insert into auth_session (user_id, token, expires_at, created_at, updated_at, user_agent, last_active_at)
     values ($1, $2, now() + interval '12 hours', now(), now(), 'Tablet', now())`, [acc, crypto.randomUUID()]);
}
async function actAs(p: P, role: Role): Promise<ActingContext> {
  const c = await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: role });
  io.ctx = c;
  return c as ActingContext;
}
const form = (c: ActingContext, fields: Record<string, string>) => {
  const f = new FormData();
  const r = renderedContext(c);
  f.set("ctx_t", r.t); f.set("ctx_r", r.r); f.set("ctx_b", r.b);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const revocations = async (membershipId: string) =>
  Number((await h.admin.query(`select count(*) from membership_revocations where membership_id = $1`, [membershipId])).rows[0].count);

let A: T;
let B: T;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant("PT Kunci A");
  B = await tenant("PT Kunci B");
});
afterAll(async () => {
  await owner?.end();
  await app?.end();
  await h?.close();
});

describe("keyed session commands (HYG-AUDIT-49 m3)", () => {
  it("Cabut Semua Sesi: the same key replays (one revocation), another body under it conflicts, a new key revokes again", async () => {
    const own = await person(A, "owner");
    const nurse = await person(A, "nurse");
    await session(nurse.acc);
    const c = await actAs(own, "owner");
    const key = crypto.randomUUID();
    const s1 = await revokeSessionAction({ n: 4 }, form(c, { key, staff: nurse.staffId, session: "" }));
    expect(s1).toMatchObject({ ok: "Semua sesi dicabut.", n: 5 });
    expect(await revocations(nurse.membershipId)).toBe(1);
    const s2 = await revokeSessionAction({ n: 4 }, form(c, { key, staff: nurse.staffId, session: "" })); // a double submit / retry
    expect(s2.ok).toBeDefined();
    expect(await revocations(nurse.membershipId)).toBe(1);
    const other = await person(A, "therapist");
    const s3 = await revokeSessionAction({ n: 5 }, form(c, { key, staff: other.staffId, session: "" }));
    expect(s3).toMatchObject({ error: expect.stringMatching(/isi lain/), n: 5 }); // conflict keeps n (kasir rule)
    expect(await revocations(other.membershipId)).toBe(0);
    await revokeSessionAction(s1, form(c, { key: crypto.randomUUID(), staff: nurse.staffId, session: "" }));
    expect(await revocations(nurse.membershipId)).toBe(2);
  });

  it("a refusal is a known answer (n moves); a dropped connection is not (n stays, the retry with the same key runs once)", async () => {
    const ownA = await person(A, "owner");
    const ap = await person(A, "admin_pusat");
    const fin = await person(A, "finance");
    const cap = await actAs(ap, "admin_pusat");
    const refused = await revokeSessionAction({ n: 1 }, form(cap, { key: crypto.randomUUID(), staff: fin.staffId, session: "" }));
    expect(refused).toMatchObject({ error: "Anda tidak memiliki akses untuk mengubah data staf ini.", n: 2 });
    const c = await actAs(ownA, "owner");
    const nurse = await person(A, "nurse");
    const key = crypto.randomUUID();
    io.drop = true;
    const lost = await revokeSessionAction({ n: 7 }, form(c, { key, staff: nurse.staffId, session: "" }));
    expect(lost).toMatchObject({ error: expect.stringMatching(/belum pasti/), n: 7 });
    expect((await revokeSessionAction(lost, form(c, { key, staff: nurse.staffId, session: "" }))).ok).toBeDefined();
    expect(await revocations(nurse.membershipId)).toBe(1);
  });

  it("Tugaskan / Akhiri tugas and Batalkan undangan replay under the same key", async () => {
    const own = await person(A, "owner");
    const ap = await person(A, "admin_pusat");
    const c = await actAs(own, "owner");
    const key = crypto.randomUUID();
    for (let i = 0; i < 2; i++) expect((await dutyAction({}, form(c, { key, staff: ap.staffId, duty: "data_protection", assign: "1" }))).ok).toBe("Tugas diberikan.");
    const rows = async () => Number((await h.admin.query(`select count(*) from staff_duties where staff_id = $1`, [ap.staffId])).rows[0].count);
    expect(await rows()).toBe(1);
    const end = crypto.randomUUID();
    for (let i = 0; i < 2; i++) expect((await dutyAction({}, form(c, { key: end, staff: ap.staffId, duty: "data_protection", assign: "0" }))).ok).toBe("Tugas diakhiri.");
    expect(await revocations(ap.membershipId)).toBe(1); // ending the duty signed the holder out once, not twice
    const inv = (await h.admin.query(
      `insert into staff_invitations (tenant_id, email, display_name, roles, branch_ids, token_hash, invited_by, expires_at)
       values ($1, 'baru@klinik-sintetis.test', 'Baru', '{nurse}', '{}', $2, $3, now() + interval '7 days') returning id`,
      [A.tenantId, "a".repeat(64), own.staffId],
    )).rows[0].id as string;
    const ck = crypto.randomUUID();
    expect((await cancelInviteAction({}, form(c, { key: ck, id: inv }))).ok).toBe("Undangan dibatalkan.");
    expect((await cancelInviteAction({}, form(c, { key: ck, id: inv }))).ok).toBe("Undangan dibatalkan."); // replay, not "not pending"
    expect((await cancelInviteAction({}, form(c, { key: crypto.randomUUID(), id: inv }))).error).toBeDefined(); // a new key runs: already cancelled
  });

  it("Undang says what is wrong with the invitation, never that the person may not invite", async () => {
    const own = await person(A, "owner");
    const c = await actAs(own, "owner");
    const branch = (await h.admin.query(`select id from branches where tenant_id = $1`, [A.tenantId])).rows[0].id as string;
    const say = async (o: Record<string, string>) => {
      const r = await inviteAction({}, form(c, { email: "sekar.undang@klinik-sintetis.test", name: "Sekar", roles: "therapist", ...o }));
      return r.error ?? (r.link ? "link" : "?");
    };
    expect(await say({})).toBe("Pilih minimal satu cabang untuk peran ini.");
    expect(await say({ branches: branch, name: "S".repeat(121) })).toBe("Nama paling panjang 120 huruf.");
    expect(await say({ branches: branch })).toBe("link");
    expect(await say({ branches: branch })).toContain("tekan Kirim Ulang di tab Undangan"); // the first answer was lost with its link
    const member = (await h.admin.query(`select email from auth_user where id = $1`, [own.acc])).rows[0].email as string;
    expect(await say({ branches: branch, email: member })).toContain("sudah terdaftar di klinik ini");
  });

  it("cross-tenant: B's owner with A's key runs B's own command; B can never revoke A's staff", async () => {
    const ownA = await person(A, "owner");
    const nurseA = await person(A, "nurse");
    const ownB = await person(B, "owner");
    const nurseB = await person(B, "nurse");
    const key = crypto.randomUUID();
    await revokeSessionAction({}, form(await actAs(ownA, "owner"), { key, staff: nurseA.staffId, session: "" }));
    const cb = await actAs(ownB, "owner");
    expect((await revokeSessionAction({}, form(cb, { key, staff: nurseB.staffId, session: "" }))).ok).toBeDefined();
    expect(await revocations(nurseB.membershipId)).toBe(1);
    const cross = await revokeSessionAction({}, form(cb, { key: crypto.randomUUID(), staff: nurseA.staffId, session: "" }));
    expect(cross.error).toBe("Data tidak ditemukan.");
    expect(await revocations(nurseA.membershipId)).toBe(1);
  });
});
