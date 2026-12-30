// Row 3: an approval nobody else in the clinic can decide says so clearly instead of pointing to a non-existent second approver.
import pg from "pg";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { requestApproval } from "../../src/modules/approvals/approvals";
import { inboxDetail, type InboxDetail } from "../../src/modules/approvals/inbox";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import type { StaffRow } from "../../src/modules/org/staff/staff";
import { nobodyElse, waitsForNobody } from "../../src/app/(app)/persetujuan/others";
import { createHarness, type Harness, testPool } from "../rls/harness";

const io = vi.hoisted(() => ({ detail: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); },
  notFound: () => { throw new Error("not found"); },
  usePathname: () => "/persetujuan/a1",
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/app/(app)/persetujuan/data", () => ({ loadDetail: async () => io.detail }));
vi.mock("../../src/app/(app)/persetujuan/actions", () => ({ decideAction: async () => ({}) }));

const member = (staffId: string, roles: { role: Role; branchIds: string[] }[], active = true): StaffRow => ({
  staffId, name: `Staf ${staffId}`, roles, active, from: new Date("2026-01-01T00:00:00Z"), to: active ? null : new Date("2026-02-01T00:00:00Z"),
});

describe("nobodyElse (pure)", () => {
  it("detects when only the requester holds an eligible approver role", () => {
    const req = { type: "catalog_clinical_review", branchId: "b1", approverRoles: ["facility_head", "owner"] as const };
    // Only me.
    expect(nobodyElse(req, [member("me", [{ role: "owner", branchIds: [] }])], "me")).toBe(true);
    // Me holding both roles still leaves nobody else.
    expect(nobodyElse(req, [member("me", [{ role: "owner", branchIds: [] }, { role: "facility_head", branchIds: ["b1"] }])], "me")).toBe(true);
    // Former employee with owner role does not count.
    expect(nobodyElse(req, [member("me", [{ role: "owner", branchIds: [] }]), member("old", [{ role: "owner", branchIds: [] }], false)], "me")).toBe(true);
  });

  it("applies branch scope to branch roles, ignores branch for catalog reviews, and counts pharmacist clinic-wide", () => {
    const staff = [
      member("me", [{ role: "facility_head", branchIds: ["b1"] }]),
      member("fh2", [{ role: "facility_head", branchIds: ["b2"] }]),
    ];
    // Branch-scoped request at b1: facility_head at b2 cannot decide it.
    expect(nobodyElse({ type: "record_late_correction", branchId: "b1", approverRoles: ["records_officer", "facility_head"] }, staff, "me")).toBe(true);
    // Clinical catalog review ignores branch: facility_head at b2 can decide it.
    expect(nobodyElse({ type: "catalog_clinical_review", branchId: "b1", approverRoles: ["facility_head", "owner"] }, staff, "me")).toBe(false);
    // Pharmacist at another branch counts everywhere for materials review.
    const withPh = [
      member("me", [{ role: "owner", branchIds: [] }]),
      member("ph", [{ role: "pharmacist", branchIds: ["b2"] }]),
    ];
    expect(nobodyElse({ type: "catalog_materials_review", branchId: "b1", approverRoles: ["pharmacist", "facility_head", "owner"] }, withPh, "me")).toBe(false);
  });
});

describe("waitsForNobody (PostgreSQL)", () => {
  let h: Harness;
  let app: pg.Pool;
  let owner: pg.Pool;
  let n = 0;
  type T = { tenantId: string; b1: string; b2?: string };
  type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string; name: string };
  const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing"];

  async function tenant(branches = 2): Promise<T> {
    const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Nobody Sintetis', 'emkm')`, [tenantId]);
    const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [tenantId, c, `Cabang ${c}`])).rows[0].id as string;
    return { tenantId, b1: await br("N1"), ...(branches > 1 ? { b2: await br("N2") } : {}) };
  }
  async function person(t: T, roles: Role[], branch?: string): Promise<P> {
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`nb${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const name = `Staf Nobody ${n}`;
    const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
    for (const role of roles) {
      const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
      if (branch && !TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
    }
    return { acc, staffId, tenantId: t.tenantId, role: roles[0], branch, name };
  }
  const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: TENANT_WIDE.includes(p.role) ? undefined : p.branch }), fn);
  const subject = () => crypto.randomUUID();

  beforeAll(async () => {
    h = await createHarness();
    app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
    owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  }, 300_000);
  afterAll(async () => { await owner?.end(); await app?.end(); await h?.close(); });

  it("true for sole owner requesting catalog_clinical_review, false once another facility_head joins, ignores other tenants, and false for facility_head in a 2-branch clinic", async () => {
    const A = await tenant(2);
    const B = await tenant(1);
    const ownA = await person(A, ["owner", "facility_head"], A.b1);
    // Another clinic has an owner and facility_head: must never count for clinic A.
    await person(B, ["owner"]);
    await person(B, ["facility_head"], B.b1);

    const id = await as(ownA, (db) => requestApproval(db, { type: "catalog_clinical_review", subjectKind: "catalog_version", subjectId: subject(), reason: "Layanan baru" }));
    const d1 = (await as(ownA, (db) => inboxDetail(db, { staffId: ownA.staffId, role: ownA.role }, id)))!;
    expect(d1.blocked).toBe("own-request");
    expect(await as(ownA, (db) => waitsForNobody(db, d1, { staffId: ownA.staffId, role: ownA.role }))).toBe(true);

    // Facility head in a 2-branch clinic cannot know whether another branch has an approver -> false.
    const fhRole: P = { ...ownA, role: "facility_head", branch: A.b1 };
    expect(await as(fhRole, (db) => waitsForNobody(db, d1, { staffId: fhRole.staffId, role: fhRole.role }))).toBe(false);

    // After adding a second active person with facility_head in clinic A, waitsForNobody becomes false.
    await person(A, ["facility_head"], A.b2!);
    expect(await as(ownA, (db) => waitsForNobody(db, d1, { staffId: ownA.staffId, role: ownA.role }))).toBe(false);
  });
});

describe("PersetujuanDetailPage nobody-else message", () => {
  type El = { props: { children: { type: (p: unknown) => Promise<React.ReactElement>; props: unknown } } };
  const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const baseDetail = (o: Partial<InboxDetail> = {}): InboxDetail => ({
    id: "a1", type: "catalog_clinical_review", typeLabel: "Review klinis katalog", state: "pending",
    requestedAt: new Date("2026-12-24T04:00:00Z"), requesterName: "Pemilik", requestedAs: "owner",
    reason: "Layanan baru", amountRupiah: null, branchId: null, branchName: null, subjectKind: "catalog_version",
    own: true, decidedAt: null, deciderName: null, decidedAs: null, decisionReason: null,
    ownerSelf: false, approverRoles: ["facility_head", "owner"], alone: false, blocked: "own-request", ...o,
  });
  async function render(nobody: boolean, role: Role = "owner", detailOverrides: Partial<InboxDetail> = {}) {
    io.detail = {
      kind: "ok",
      detail: baseDetail(detailOverrides),
      ctx: { t: "t1", r: role, b: "" },
      catalog: null, before: null, correction: null, subject: null, counted: false, causes: [],
      queue: { waiting: 0, next: null, done: null },
      nobody,
    };
    const { default: Page } = await import("../../src/app/(app)/persetujuan/[id]/page");
    const el = Page({ params: Promise.resolve({ id: "a1" }), searchParams: Promise.resolve({}) }) as unknown as El;
    const body = el.props.children;
    return renderToStaticMarkup((await body.type(body.props)) as never);
  }

  it("renders owner guidance with Buka Staf link when nobody is true, and keeps original copy when nobody is false", async () => {
    const aloneHtml = await render(true, "owner");
    expect(text(aloneHtml)).toContain("Anda pengaju, jadi tidak dapat menyetujui.");
    expect(text(aloneHtml)).toContain("Belum ada orang lain di klinik ini yang boleh memutuskan. Undang orang kedua sebagai Penanggung Jawab Klinik atau Owner, atau tarik ajuan ini di halaman layanannya dan minta Manajer mengajukannya, supaya Anda yang memutuskan.");
    expect(aloneHtml).toContain('href="/staf"');
    expect(text(aloneHtml)).toContain("Buka Staf");

    // Non-owner reader gets "Minta Owner mengundang" without Buka Staf link; manager on catalog_materials_review gets no "supaya Anda" clause.
    const mgrHtml = await render(true, "manager", { type: "catalog_materials_review", approverRoles: ["pharmacist", "facility_head", "owner"] });
    expect(text(mgrHtml)).toContain("Minta Owner mengundang orang kedua sebagai Apoteker atau Penanggung Jawab Klinik atau Owner.");
    expect(text(mgrHtml)).not.toContain("supaya Anda");
    expect(mgrHtml).not.toContain('href="/staf"');

    // nobody = false keeps original wording untouched.
    const normalHtml = await render(false, "owner");
    expect(text(normalHtml)).toContain("Anda pengaju, jadi tidak dapat menyetujui. Penyetuju lain di klinik ini yang memutuskan.");
    expect(normalHtml).not.toContain('href="/staf"');
  });
});
