// Wave 37 lane orang-staf (0665): staff name correction (staff_name_set, staff_name_history, staff_name_at, setNameAction).
// Real PostgreSQL: Owner corrects anyone including self, Admin Pusat corrects only non-privileged colleagues, other roles refused,
// cross-tenant not found, optimistic concurrency (seen), normalization & validation, pending return invitations follow,
// action replay and dropped-connection retry, append-only immutability, and historical staff_name_at across three dates.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { endMembership } from "../../src/modules/org/access/access";
import { renderedContext } from "../../src/modules/org/context/context";
import { type ActingContext, assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { acceptInvite, inviteBack, listInvitations, listStaff, setStaffName, staffNameHistory } from "../../src/modules/org/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

const io = vi.hoisted(() => ({ ctx: null as unknown, pool: null as unknown, drop: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({ stepUp: async () => stepUpForTests(), freshStepUp: async () => null }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => ({ kind: "ok", active: { context: io.ctx, clinic: { tenantId: "t", name: "PT Nama Sintetis" } } }),
  appPool: async () => {
    if (io.drop) { io.drop = false; throw new Error("Connection terminated unexpectedly"); }
    return io.pool;
  },
}));

const { setNameAction } = await import("../../src/modules/org/staff/actions");
const { issueRecoveryAction } = await import("../../src/app/(app)/staf/pulihkan-actions");

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; email: string; staffId: string; name: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "admin_pusat", "finance", "auditor", "central_cs", "marketing", "purchasing"];

async function tenant(label = "PT Nama Sintetis"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, label]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'Cabang 1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role, name = `Staf Nama ${++n}`): Promise<P> {
  const email = `nama${++n}@klinik-sintetis.test`;
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [email])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, email, staffId, name, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) =>
  x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}${e.reason ? `:${e.reason}` : ""}` : `raw:${(e as { code?: string }).code ?? ""} ${(e as Error).message}`));
const wib = (days = 0) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const form = (c: ActingContext, fields: Record<string, string>) => {
  const f = new FormData();
  const r = renderedContext(c);
  f.set("ctx_t", r.t); f.set("ctx_r", r.r); f.set("ctx_b", r.b);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

let A: T; let B: T;
let OWN: P; let AP: P; let AP2: P; let FIN: P; let MGR: P; let FH: P; let BOWN: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant("PT Nama A");
  B = await tenant("PT Nama B");
  OWN = await person(A, "owner", "Pemilik Klinik A");
  AP = await person(A, "admin_pusat", "Admin Pusat Satu");
  AP2 = await person(A, "admin_pusat", "Admin Pusat Dua");
  FIN = await person(A, "finance", "Staf Keuangan");
  MGR = await person(A, "manager", "Manajer Cabang");
  FH = await person(A, "facility_head", "Penanggung Jawab");
  BOWN = await person(B, "owner", "Pemilik Klinik B");
});
afterAll(async () => { await owner?.end(); await app?.end(); await h?.close(); });

describe("staff_name_set and staff_name_history", () => {
  it("1. Owner corrects a nurse: listStaff updates, history records old/new/reason/who, audit holds neither name", async () => {
    const nur = await person(A, "nurse", "Siti Rahmwati");
    await as(OWN, (db) => setStaffName(db, nur.staffId, { seen: "Siti Rahmwati", name: "Siti Rahmawati", reason: "Salah ketik saat mengundang" }));
    const listed = (await as(OWN, (db) => listStaff(db))).find((s) => s.staffId === nur.staffId)!;
    expect(listed.name).toBe("Siti Rahmawati");
    const hist = await as(OWN, (db) => staffNameHistory(db, nur.staffId));
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ from: "Siti Rahmwati", to: "Siti Rahmawati", reason: "Salah ketik saat mengundang", by: OWN.name });
    expect(hist[0].at).toBeInstanceOf(Date);
    const audits = (await h.admin.query<{ reason_code: string; raw: string }>(
      `select a.reason_code, a::text as raw from audit_events a where a.object_kind = 'staff' and a.object_id = $1 and a.reason_code = 'staff_name_changed'`,
      [nur.staffId],
    )).rows;
    expect(audits).toHaveLength(1);
    expect(audits[0].raw).not.toContain("Rahmwati");
    expect(audits[0].raw).not.toContain("Rahmawati");
  });

  it("2. Owner corrects himself; Admin Pusat corrects nurse only; manager and facility head refused", async () => {
    const selfOwn = await person(A, "owner", "Owner Typo");
    await as(selfOwn, (db) => setStaffName(db, selfOwn.staffId, { seen: "Owner Typo", name: "Owner Benar", reason: "Perbaikan nama sendiri" }));
    expect((await as(selfOwn, (db) => listStaff(db))).find((s) => s.staffId === selfOwn.staffId)?.name).toBe("Owner Benar");

    const nur = await person(A, "nurse", "Perawat Awal");
    await as(AP, (db) => setStaffName(db, nur.staffId, { seen: "Perawat Awal", name: "Perawat Benar", reason: "Salah ejaan di undangan" }));
    expect((await as(AP, (db) => staffNameHistory(db, nur.staffId)))[0]).toMatchObject({ from: "Perawat Awal", to: "Perawat Benar", by: AP.name });

    for (const target of [OWN, AP2, FIN, AP, FH]) {
      expect(await why(as(AP, (db) => setStaffName(db, target.staffId, { seen: target.name, name: `${target.name} X`, reason: "Coba ubah staf" }))), target.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(AP, (db) => staffNameHistory(db, target.staffId))), `hist ${target.role}`).toMatch(/^ERR_FORBIDDEN/);
    }
    for (const actor of [MGR, FH]) {
      expect(await why(as(actor, (db) => setStaffName(db, nur.staffId, { seen: "Perawat Benar", name: "Perawat Lain", reason: "Tidak berwenang" }))), actor.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(actor, (db) => staffNameHistory(db, nur.staffId))), `hist ${actor.role}`).toMatch(/^ERR_FORBIDDEN/);
    }
  });

  it("3. Another clinic's Owner gets ERR_NOT_FOUND for set and history", async () => {
    const nur = await person(A, "nurse", "Perawat Klinik A");
    expect(await why(as(BOWN, (db) => setStaffName(db, nur.staffId, { seen: "Perawat Klinik A", name: "Perawat Diubah B", reason: "Uji lintas klinik" })))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BOWN, (db) => staffNameHistory(db, nur.staffId)))).toMatch(/^ERR_NOT_FOUND/);
  });

  it("4. Two people at once: stale seen with different name -> name_moved; stale seen with same new name -> idempotent no-op", async () => {
    const nur = await person(A, "nurse", "Dewi Kartka");
    await as(OWN, (db) => setStaffName(db, nur.staffId, { seen: "Dewi Kartka", name: "Dewi Kartika", reason: "Salah ketik huruf i" }));
    expect(await why(as(AP, (db) => setStaffName(db, nur.staffId, { seen: "Dewi Kartka", name: "Dewi Kartini", reason: "Saya kira Kartini" })))).toBe("ERR_VERSION_CONFLICT:name_moved");
    expect((await as(OWN, (db) => listStaff(db))).find((s) => s.staffId === nur.staffId)?.name).toBe("Dewi Kartika");
    // Second person submits the exact same new name with the old seen: succeeds silently without a second history row.
    expect(await why(as(AP, (db) => setStaffName(db, nur.staffId, { seen: "Dewi Kartka", name: "Dewi Kartika", reason: "Salah ketik huruf i" })))).toBe("ok");
    expect(await as(OWN, (db) => staffNameHistory(db, nur.staffId))).toHaveLength(1);
  });

  it("5. Validation (same_name, short, 121 chars, short reason, control char) and whitespace normalization", async () => {
    const nur = await person(A, "nurse", "Larasati");
    expect(await why(as(OWN, (db) => setStaffName(db, nur.staffId, { seen: "Larasati", name: "Larasati", reason: "Tidak berubah sama sekali" })))).toBe("ERR_INVALID_INPUT:same_name");
    expect(await why(as(OWN, (db) => setStaffName(db, nur.staffId, { seen: "Larasati", name: "A", reason: "Nama terlalu pendek" })))).toBe("ERR_INVALID_INPUT:name");
    expect(await why(as(OWN, (db) => setStaffName(db, nur.staffId, { seen: "Larasati", name: "A".repeat(121), reason: "Nama terlalu panjang" })))).toBe("ERR_INVALID_INPUT:name");
    expect(await why(as(OWN, (db) => setStaffName(db, nur.staffId, { seen: "Larasati", name: "Siti\x07Rahma", reason: "Karakter kontrol" })))).toBe("ERR_INVALID_INPUT:name");
    expect(await why(as(OWN, (db) => setStaffName(db, nur.staffId, { seen: "Larasati", name: "Laras Putri", reason: "typo" })))).toBe("ERR_INVALID_INPUT:reason");
    await as(OWN, (db) => setStaffName(db, nur.staffId, { seen: "Larasati", name: "  Siti   Rahmawati ", reason: "Merapikan spasi nama" }));
    expect((await as(OWN, (db) => listStaff(db))).find((s) => s.staffId === nur.staffId)?.name).toBe("Siti Rahmawati");
  });

  it("6. Staff who left with an open return invitation: record and invitation carry the new name, and stay after acceptance", async () => {
    const nur = await person(A, "nurse", "Rina Kembali Typo");
    await as(OWN, (db) => endMembership(db, nur.staffId));
    const inv = await as(OWN, (db) => inviteBack(db, { staffId: nur.staffId, roles: ["nurse"], branchIds: [A.b1], startOn: wib() }));
    await as(OWN, (db) => setStaffName(db, nur.staffId, { seen: "Rina Kembali Typo", name: "Rina Kembali Benar", reason: "Perbaikan sebelum masuk lagi" }));
    expect((await as(OWN, (db) => listStaff(db))).find((s) => s.staffId === nur.staffId)?.name).toBe("Rina Kembali Benar");
    expect((await as(OWN, (db) => listInvitations(db))).find((i) => i.id === inv.invitationId)?.name).toBe("Rina Kembali Benar");
    await acceptInvite(app, inv.token, nur.acc);
    expect((await as(OWN, (db) => listStaff(db))).find((s) => s.staffId === nur.staffId)?.name).toBe("Rina Kembali Benar");
  });

  it("7. setNameAction: same key replays once; dropped connection then retry with same key writes one row", async () => {
    const nur = await person(A, "nurse", "Nadia Aksi");
    const c = (await resolveContext(app, OWN.acc, { tenantId: A.tenantId, actingRole: "owner" })) as ActingContext;
    io.ctx = c;
    const k1 = crypto.randomUUID();
    const s1 = await setNameAction({ n: 1 }, form(c, { key: k1, staff: nur.staffId, seen: "Nadia Aksi", name: "Nadia Satu", reason: "Salah tulis nama awal" }));
    expect(s1).toMatchObject({ ok: "Nama diperbaiki.", n: 2 });
    const s2 = await setNameAction({ n: 1 }, form(c, { key: k1, staff: nur.staffId, seen: "Nadia Aksi", name: "Nadia Satu", reason: "Salah tulis nama awal" }));
    expect(s2.ok).toBe("Nama diperbaiki.");
    expect(await as(OWN, (db) => staffNameHistory(db, nur.staffId))).toHaveLength(1);

    // Lost answer: n stays, retry with the same key commits once.
    const k2 = crypto.randomUUID();
    io.drop = true;
    const lost = await setNameAction({ n: 5 }, form(c, { key: k2, staff: nur.staffId, seen: "Nadia Satu", name: "Nadia Dua", reason: "Perubahan nama kedua" }));
    expect(lost).toMatchObject({ error: expect.stringMatching(/belum pasti/), n: 5 });
    const retried = await setNameAction(lost, form(c, { key: k2, staff: nur.staffId, seen: "Nadia Satu", name: "Nadia Dua", reason: "Perubahan nama kedua" }));
    expect(retried).toMatchObject({ ok: "Nama diperbaiki.", n: 6 });
    expect(await as(OWN, (db) => staffNameHistory(db, nur.staffId))).toHaveLength(2);

    // Refusal copy: same_name and name_moved.
    const same = await setNameAction({ n: 6 }, form(c, { key: crypto.randomUUID(), staff: nur.staffId, seen: "Nadia Dua", name: "Nadia Dua", reason: "Coba nama sama" }));
    expect(same.error).toBe("Nama ini sama dengan yang sekarang. Tulis nama yang benar.");
    const moved = await setNameAction({ n: 7 }, form(c, { key: crypto.randomUUID(), staff: nur.staffId, seen: "Nadia Satu", name: "Nadia Tiga", reason: "Coba seen lama" }));
    expect(moved.error).toBe("Nama ini baru saja diubah orang lain. Muat ulang halaman untuk melihat nama yang sekarang, lalu ubah lagi bila masih perlu.");
  });

  it("8. staff_name_changes is append-only (UPDATE/DELETE/TRUNCATE refused even for admin) and closed to clinic_app", async () => {
    const nur = await person(A, "nurse", "Imutabel Satu");
    await as(OWN, (db) => setStaffName(db, nur.staffId, { seen: "Imutabel Satu", name: "Imutabel Dua", reason: "Uji sifat append-only" }));
    const id = (await h.admin.query(`select id from staff_name_changes where staff_id = $1`, [nur.staffId])).rows[0].id as string;
    await expect(h.admin.query(`update staff_name_changes set new_name = 'Diubah' where id = $1`, [id])).rejects.toMatchObject({ code: "55000" });
    await expect(h.admin.query(`delete from staff_name_changes where id = $1`, [id])).rejects.toMatchObject({ code: "55000" });
    await expect(h.admin.query(`truncate staff_name_changes`)).rejects.toMatchObject({ code: "42501" });
    await expect(as(OWN, (db) => db.query(`select * from staff_name_changes`))).rejects.toMatchObject({ code: "42501" });
  });

  it("9. Really at once: the second waits for the first; a role that ended during that wait no longer counts", async () => {
    const nur = await person(A, "nurse", "Putu Ayuu");
    const ap = await person(A, "admin_pusat", "Admin Pusat Pamit");
    const set = (seen: string, name: string) => (db: pg.PoolClient) => setStaffName(db, nur.staffId, { seen, name, reason: "Salah ketik nama" });
    const got = await Promise.all([why(as(OWN, set("Putu Ayuu", "Putu Ayu"))), why(as(ap, set("Putu Ayuu", "Putu Ayua")))]);
    expect(got.sort()).toEqual(["ERR_VERSION_CONFLICT:name_moved", "ok"]);
    const hist = await as(OWN, (db) => staffNameHistory(db, nur.staffId));
    expect(hist).toHaveLength(1);

    const c = await resolveContext(app, ap.acc, { tenantId: A.tenantId, actingRole: "admin_pusat" });
    const holder = await owner.connect();
    try {
      await holder.query("begin");
      await holder.query(`select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1::text, 0))`, [A.tenantId]);
      const late = why(withTenantContext(app, c, set(hist[0].to, "Putu Terlambat")));
      await vi.waitFor(async () => {
        const { rowCount } = await h.admin.query(
          `select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`);
        expect(rowCount).toBe(1);
      }, { timeout: 10_000, interval: 50 });
      await holder.query(`update memberships set effective_to = clock_timestamp() where tenant_id = $1 and account_id = $2`, [A.tenantId, ap.acc]);
      await holder.query("commit");
      expect(await late).toMatch(/^ERR_FORBIDDEN/);
    } finally {
      await holder.query("rollback").catch(() => {});
      holder.release();
    }
    expect(await as(OWN, (db) => staffNameHistory(db, nur.staffId))).toHaveLength(1);
  });

  it("Row 2 helper: staff_name_at across A -> B -> C returns A, B, C for three dates and C for NULL", async () => {
    const p = await person(A, "doctor", "dr. Nama A");
    // As text: a JavaScript Date has no microseconds, so t1 could fall before a change made in the same millisecond.
    const t0 = (await h.admin.query<{ t: string }>(`select clock_timestamp()::text as t`)).rows[0].t;
    await as(OWN, (db) => setStaffName(db, p.staffId, { seen: "dr. Nama A", name: "dr. Nama B", reason: "Perubahan pertama ke B" }));
    const t1 = (await h.admin.query<{ t: string }>(`select clock_timestamp()::text as t`)).rows[0].t;
    await as(OWN, (db) => setStaffName(db, p.staffId, { seen: "dr. Nama B", name: "dr. Nama C", reason: "Perubahan kedua ke C" }));
    const t2 = (await h.admin.query<{ t: string }>(`select clock_timestamp()::text as t`)).rows[0].t;
    const at = async (ts: string | null) =>
      (await h.admin.query<{ n: string }>(`select public.staff_name_at($1, $2, $3) as n`, [A.tenantId, p.staffId, ts])).rows[0].n;
    expect([await at(t0), await at(t1), await at(t2), await at(null)]).toEqual(["dr. Nama A", "dr. Nama B", "dr. Nama C", "dr. Nama C"]);
  });
});

describe("Pulihkan Akses with a new sign-in e-mail: what the Owner reads", () => {
  it("each refusal names the way on, and the link says which address to use afterwards", async () => {
    const nur = await person(A, "nurse", "Email Lama");
    const c = (await resolveContext(app, OWN.acc, { tenantId: A.tenantId, actingRole: "owner" })) as ActingContext;
    io.ctx = c;
    const send = (staffId: string, new_email: string) =>
      issueRecoveryAction({}, form(c, { key: crypto.randomUUID(), staff: staffId, identity_checked: "ya", note: "Bertemu langsung, KTP dicocokkan", totp_code: "123456", new_email }));
    expect((await send(nur.staffId, "abc")).error).toBe("Email baru belum benar. Contoh: staf@klinik.id.");
    expect((await send(nur.staffId, ` ${nur.email.toUpperCase()} `)).error).toBe("Email baru sama dengan yang sekarang. Kosongkan kalau emailnya tidak diganti.");
    expect((await send(nur.staffId, OWN.email)).error).toBe("Email ini tidak bisa dipakai. Minta alamat email lain.");
    const away = await person(A, "nurse", "Sedang Berhenti");
    await as(OWN, (db) => endMembership(db, away.staffId));
    await as(OWN, (db) => inviteBack(db, { staffId: away.staffId, roles: ["nurse"], branchIds: [A.b1], startOn: wib() }));
    expect((await send(away.staffId, "kembali@klinik-sintetis.test")).error).toBe("Staf ini belum bekerja kembali. Ganti emailnya setelah undangan kembalinya diterima.");
    const made = await send(nur.staffId, "Email.Baru@klinik-sintetis.test");
    expect(made.ok).toContain("Setelah tautan dipakai, ia masuk dengan email email.baru@klinik-sintetis.test.");
    expect(made.link).toMatch(/\/masuk\/pulihkan#/);
    // the refusal without a reason of its own still says what to do
    expect((await send(nur.staffId, "lain@klinik-sintetis.test")).error).toBe("Masih ada tautan pemulihan yang berlaku untuk staf ini. Batalkan dulu untuk membuat yang baru.");
  });
});
