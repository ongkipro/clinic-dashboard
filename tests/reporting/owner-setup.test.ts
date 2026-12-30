// GAP-17 — "Persiapan klinik" on the Owner home (DEC-156 (5)): what is missing before go-live, linked; hidden when complete; read-only;
// Owner only. Pure model and view on synthetic facts; the role gate on a recording fake client; the reader on PostgreSQL under RLS as the
// owner (an empty clinic lists every gap, recorded facts clear them, another tenant's facts never count).
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ ctx: null as unknown, sql: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.ctx, appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", async (orig) => ({
  ...(await orig<typeof import("../../src/db/rls/context")>()),
  withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => Promise<unknown>) =>
    fn({ query: async (sql: string) => { io.sql.push(sql); return { rows: [] }; } }),
}));

const { setupGroups, setupItems, readOwnerSetup } = await import("../../src/app/(app)/ringkasan/owner/setup");
const { SetupCard } = await import("../../src/app/(app)/ringkasan/owner/view");
const { loadSetup } = await import("../../src/app/(app)/ringkasan/owner/data");
type Facts = import("../../src/app/(app)/ringkasan/owner/setup").SetupFacts;
type BranchFacts = import("../../src/app/(app)/ringkasan/admin-pusat/load").BranchFacts;

const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const TODAY = "2026-12-05";
const cred = (staffId: string, kind: BranchFacts["credentials"][number]["kind"]): BranchFacts["credentials"][number] => ({ staffId, kind, profession: "dokter", branchId: kind === "str" ? null : "a", state: "verified", validFrom: "2025-01-01", expiresOn: "2027-01-01", superseded: false });
const branchFacts = (over: Partial<BranchFacts> = {}): BranchFacts => ({
  branches: [{ id: "a", code: "A01", name: "Cabang A", timezone: "Asia/Jakarta", licenceComplete: true, published: true }],
  hours: { a: 7 }, rooms: { a: 2 }, services: { a: ["s1"] }, activeServiceIds: ["s1"],
  staff: [
    { staffId: "d1", name: "Dokter A", active: true, roles: [{ role: "doctor", branchIds: ["a"] }] },
    { staffId: "f1", name: "Kasir A", active: true, roles: [{ role: "fo_cashier", branchIds: ["a"] }] },
    { staffId: "p1", name: "Pembelian", active: true, roles: [{ role: "purchasing", branchIds: [] }] },
  ],
  credentials: [cred("d1", "str"), cred("d1", "sip")], today: { a: TODAY }, ...over,
});
const complete = (over: Partial<Facts> = {}): Facts =>
  ({ branch: branchFacts(), taxProfileSet: true, paymentMethodsConfirmed: true, stockItems: 3, branchesWithStock: ["a"], ...over });

describe("GAP-17 setup completeness (pure)", () => {
  it("a complete clinic has nothing to show", () => {
    expect(setupItems(complete())).toEqual([]);
  });
  it("names each missing fact with the page that fixes it, clinic facts first", () => {
    const items = setupItems(complete({
      taxProfileSet: false, paymentMethodsConfirmed: false, branchesWithStock: [],
      branch: branchFacts({ hours: {}, branches: [{ id: "a", code: "A01", name: "Cabang A", timezone: "Asia/Jakarta", licenceComplete: false, published: false }] }),
    }));
    expect(items.map((i) => [i.key, i.href])).toEqual([
      ["pajak", "/pengaturan/pajak"], ["metode-bayar", "/pengaturan/uang#SET-14-t"],
      ["a-jam", "/pengaturan/cabang/a#jam"], ["a-izin", "/pengaturan/cabang/a#izin"], ["a-stok", undefined],
    ]);
    expect(items.find((i) => i.key === "a-stok")!.text).toBe("Stok awal belum diisi (Apoteker atau Pembelian)");
  });
  it("catalog, prices, staff and stock items; several branches are named", () => {
    const b2 = { id: "b", code: "B01", name: "Cabang B", timezone: "Asia/Jakarta", licenceComplete: true, published: true };
    const items = setupItems(complete({ stockItems: 0, branch: branchFacts({ activeServiceIds: [], branches: [...branchFacts().branches, b2], hours: { a: 7, b: 7 }, rooms: { a: 1, b: 1 }, services: { a: ["s1"], b: ["s1"] } }) }));
    expect(items.map((i) => i.key)).toEqual(["katalog", "barang", "a-harga", "b-harga", "b-staf"]);
    expect(items.find((i) => i.key === "b-staf")).toMatchObject({ group: "Cabang B", text: "Belum ada staf" }); // the branch is the group, not a prefix on every row
    expect(setupGroups(items).map((g) => [g.title, g.items.length])).toEqual([["Layanan dan stok", 2], ["Cabang A", 1], ["Cabang B", 2]]); // subjects first, then branches; no item lost
    expect(items.find((i) => i.key === "katalog")!.href).toBe("/layanan");
    expect(items.find((i) => i.key === "barang")!.href).toBeUndefined(); // stock is not the owner's page
  });
  it("a service nobody may do, no consent text and no planned shift are named; a missing permit names the person (d-start)", () => {
    const items = setupItems(complete({ servicesWithoutStaff: 2, careTextPublished: false, shiftsPlanned: false, branch: branchFacts({ credentials: [] }) }));
    expect(items.map((i) => [i.key, i.href])).toEqual([["pelaksana", "/layanan"], ["teks-persetujuan", "/privasi"], ["jadwal", "/jadwal-staf"], ["a-kredensial", "/staf?segmen=kredensial"]]);
    expect(items[0].text).toBe("2 layanan belum punya staf yang boleh mengerjakannya");
    expect(items[3].text).toContain("STR dan SIP yang sudah diperiksa untuk cabang ini: Dokter A.");
  });
  it("a branch whose treatments use material but has no room depot is told so, under the services row of the preparation list (d-start)", () => {
    const items = setupItems(complete({ branchesWithoutRoomDepot: ["a"] }));
    expect(items.map((i) => [i.key, i.href])).toEqual([["a-depot", undefined]]);
    expect(items[0].text).toContain("Depot ruang tindakan belum dibuat");
  });
  it("the start date of the product group rules is asked for once the clinic has products, until it is set (P20)", () => {
    const keys = (r: { started: boolean; products: number; incomplete: number }) => setupItems(complete({ productRules: r })).map((i) => [i.key, i.href]);
    expect(keys({ started: false, products: 4, incomplete: 1 })).toEqual([["golongan-produk", "/stok/golongan"]]);
    expect([keys({ started: true, products: 4, incomplete: 1 }), keys({ started: false, products: 0, incomplete: 0 })]).toEqual([[], []]);
  });
  it("a fact that could not be read is left out, never reported as missing", () => {
    expect(setupItems({ branch: null, taxProfileSet: null, paymentMethodsConfirmed: null, stockItems: null, branchesWithStock: null })).toEqual([]);
    expect(setupItems(complete({ branchesWithStock: null }))).toEqual([]);
  });
  it("names missing front desk and doctor roles per staffed branch, recognises central_cs, and points to /staf when no stock actor exists (row 5)", () => {
    // Only a manager at branch a: both FO/Kasir and Dokter are missing.
    const mgrOnly = setupItems(complete({
      branch: branchFacts({
        staff: [
          { staffId: "m1", name: "Manajer A", active: true, roles: [{ role: "manager", branchIds: ["a"] }] },
          { staffId: "p1", name: "Pembelian", active: true, roles: [{ role: "purchasing", branchIds: [] }] },
        ],
      }),
    }));
    expect(mgrOnly).toEqual([
      { key: "a-peran", group: "Cabang A", text: "Belum ada FO/Kasir untuk mendaftarkan pasien dan Dokter untuk memeriksa pasien", href: "/staf" },
    ]);

    // central_cs in the clinic covers the front desk of every branch.
    const b2 = { id: "b", code: "B01", name: "Cabang B", timezone: "Asia/Jakarta", licenceComplete: true, published: true };
    const withCs = setupItems(complete({
      branchesWithStock: ["a", "b"],
      branch: branchFacts({
        branches: [...branchFacts().branches, b2],
        hours: { a: 7, b: 7 }, rooms: { a: 1, b: 1 }, services: { a: ["s1"], b: ["s1"] },
        staff: [
          { staffId: "d1", name: "Dokter A", active: true, roles: [{ role: "doctor", branchIds: ["a"] }] },
          { staffId: "m2", name: "Manajer B", active: true, roles: [{ role: "manager", branchIds: ["b"] }] },
          { staffId: "cs1", name: "CS Pusat", active: true, roles: [{ role: "central_cs", branchIds: [] }] },
          { staffId: "p1", name: "Pembelian", active: true, roles: [{ role: "purchasing", branchIds: [] }] },
        ],
      }),
    }));
    expect(withCs).toEqual([
      { key: "b-peran", group: "Cabang B", text: "Belum ada Dokter untuk memeriksa pasien", href: "/staf" },
    ]);

    // No pharmacist or purchasing person changes bracket words and links to /staf for barang, stok, depot.
    const noStockStaff = branchFacts({
      staff: [
        { staffId: "d1", name: "Dokter A", active: true, roles: [{ role: "doctor", branchIds: ["a"] }] },
        { staffId: "f1", name: "Kasir A", active: true, roles: [{ role: "fo_cashier", branchIds: ["a"] }] },
      ],
    });
    const barang = setupItems(complete({ stockItems: 0, branch: noStockStaff }));
    expect(barang).toEqual([
      { key: "barang", group: "Layanan dan stok", text: "Barang stok belum didaftarkan (undang dulu Apoteker atau Pembelian)", href: "/staf" },
    ]);
    const stokDepot = setupItems(complete({ branchesWithStock: [], branchesWithoutRoomDepot: ["a"], branch: noStockStaff }));
    expect(stokDepot).toEqual([
      { key: "a-stok", group: "Cabang A", text: "Stok awal belum diisi (undang dulu Apoteker atau Pembelian)", href: "/staf" },
      { key: "a-depot", group: "Cabang A", text: "Depot ruang tindakan belum dibuat, jadi bahan tindakan belum bisa disiapkan (undang dulu Apoteker atau Pembelian)", href: "/staf" },
    ]);
  });
  it("distinguishes services waiting for approval from an empty catalogue (row 6)", () => {
    const empty = (servicesWaiting?: number | null) =>
      setupItems(complete({ servicesWaiting, branch: branchFacts({ activeServiceIds: [], services: { a: [] } }) })).find((i) => i.key === "katalog")!;
    expect(empty(0)).toMatchObject({ text: "Katalog layanan masih kosong", href: "/layanan" });
    expect(empty(null)).toMatchObject({ text: "Katalog layanan masih kosong", href: "/layanan" });
    expect(empty(2)).toMatchObject({ text: "2 layanan menunggu persetujuan, belum bisa dipakai", href: "/persetujuan" });
  });
  it("reports missing required room kinds, unpublished photo consent text, and forward-looking shifts wording (row 7)", () => {
    const items = setupItems(complete({
      roomsMissing: [{ branchId: "a", kind: "consultation" }, { branchId: "a", kind: "treatment" }],
      careTextPublished: false,
      photoTextPublished: false,
      shiftsPlanned: false,
    }));
    expect(items.map((i) => [i.key, i.text, i.href])).toEqual([
      ["teks-persetujuan", "Teks persetujuan pasien belum diterbitkan", "/privasi"],
      ["teks-foto", "Teks persetujuan foto klinis belum diterbitkan", "/privasi"],
      ["jadwal", "Jadwal kerja staf belum diisi untuk hari ini dan seterusnya", "/jadwal-staf"],
      ["a-ruang-jenis", "Belum ada ruang konsultasi dan ruang tindakan, padahal layanan cabang ini memerlukannya", "/pengaturan/cabang/a#ruang"],
    ]);
    // Branch with 0 rooms reports "Ruang belum diisi" only, never duplicate room-kind item.
    const noRooms = setupItems(complete({
      roomsMissing: [{ branchId: "a", kind: "treatment" }],
      branch: branchFacts({ rooms: { a: 0 } }),
    }));
    expect(noRooms.map((i) => i.key)).toEqual(["a-ruang"]);
  });
});

describe("GAP-17 card (view)", () => {
  it("renders nothing when complete; otherwise one closed line that opens natively to grouped items with Lengkapi links and plain text for others' work", () => {
    expect(renderToStaticMarkup(h(SetupCard, { items: [] }))).toBe("");
    const out = renderToStaticMarkup(h(SetupCard, { items: [{ key: "pajak", group: "Pajak dan uang", text: "Profil pajak (NPWP, status PKP) belum diisi", href: "/pengaturan/pajak" }, { key: "barang", group: "Layanan dan stok", text: "Barang stok belum didaftarkan (Apoteker atau Pembelian)" }] }));
    expect(text(out)).toContain("Persiapan klinik");
    expect(text(out)).toContain("2 hal belum lengkap");
    expect(out).toMatch(/<details(?![^>]*\sopen)[^>]*><summary/); // closed at first, no script needed
    expect(text(out)).toMatch(/Pajak dan uang .*Layanan dan stok/);
    expect(out).toContain('href="/pengaturan/pajak"');
    expect(text(out)).toContain("Lengkapi");
    expect(out).toMatch(/data-setup-item="barang"[^]*<p[^>]*>Barang stok/);
    expect(out).not.toMatch(/Rp\s?\d/);
  });
});

describe("GAP-17 role scope (loader gate)", () => {
  const ctx = (role: string) => ({ kind: "ok", active: { context: { actingRole: role, tenantId: "t", staffId: "s" }, branches: [] } });
  beforeEach(() => { io.sql = []; });
  it("every role except the owner gets nothing and no query runs", async () => {
    for (const role of ["admin_pusat", "manager", "finance", "fo_cashier", "doctor", "auditor", "pharmacist"]) {
      io.ctx = ctx(role);
      expect(await loadSetup()).toEqual([]);
    }
    io.ctx = { kind: "redirect", to: "/masuk" };
    expect(await loadSetup()).toEqual([]);
    expect(io.sql).toEqual([]);
  });
  it("the owner's read touches no money, patient or clinical table and writes nothing", async () => {
    io.ctx = ctx("owner");
    await loadSetup();
    const all = io.sql.join("\n");
    expect(all).toMatch(/tax_profile_changes/);
    expect(all).not.toMatch(/tax_profile_get|tenant_actor_lock|advisory/); // no tenant-wide lock from a home-page read
    expect(all).not.toMatch(/\b(payments|invoices?|refunds|receivables|commission\w*|patients|visits|examinations|prescriptions|journal\w*)\b/i);
    expect(all).not.toMatch(/\b(insert|update|delete)\b/i);
  });
});

describe("GAP-17 reader on PostgreSQL (synthetic, RLS as the owner)", async () => {
  const real = await vi.importActual<typeof import("../../src/db/rls/context")>("../../src/db/rls/context");
  const { openAppPool } = await import("../../src/db/rls/pool");
  const { createHarness, testPool } = await import("../rls/harness");
  const { assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
  type H = Awaited<ReturnType<typeof createHarness>>;
  let hn: H; let app: import("pg").Pool; let own: import("pg").Pool; let seq = 0;
  async function world(name: string) {
    const t = (await hn.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await hn.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [t, name]);
    const branch = (await hn.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'C1', $2, 'Asia/Jakarta') returning id`, [t, `Cabang ${name}`])).rows[0].id as string;
    const acc = (await hn.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`ow${++seq}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(own, { tenantId: t, accountId: acc, displayName: `Pemilik ${name}` });
    await assignRole(hn.admin, { tenantId: t, staffId, role: "owner" });
    const as = async () => real.withTenantContext(app, await resolveContext(app, acc, { tenantId: t, actingRole: "owner" }), (db) => readOwnerSetup(db));
    return { t, branch, staffId, as };
  }
  beforeAll(async () => {
    process.env.DEPLOY_ENV = "local";
    hn = await createHarness();
    app = await openAppPool({ connectionString: hn.urlAs(await hn.createLoginRole("", [real.APP_GROUP_ROLE])), max: 4 });
    own = testPool({ connectionString: hn.ownerUrl(), max: 2 });
  }, 300_000);
  afterAll(async () => { await app?.end(); await own?.end(); await hn?.close(); });

  it("an empty clinic lists every gap; recorded tax profile, payment methods and a stock item change it; another tenant's facts never count", async () => {
    const a = await world("A");
    const b = await world("B");
    const keys = async () => (await a.as()).map((i) => i.key.replace(a.branch, "br"));
    expect(await keys()).toEqual(["pajak", "metode-bayar", "katalog", "barang", "teks-persetujuan", "teks-foto", "jadwal", "br-jam", "br-ruang", "br-layanan", "br-staf", "br-izin"]);
    // tenant B confirms everything clinic-level: A's card is unchanged (RLS; TEN-1)
    const confirm = async (w: typeof a) => {
      await hn.admin.query(`insert into tax_profile_changes (tenant_id, is_pkp, reason, command_key, changed_by, changed_as) values ($1, false, 'Onboarding', $2, $3, 'owner')`, [w.t, `tax-key-${++seq}`, w.staffId]);
      await hn.admin.query(`insert into setting_versions (tenant_id, key, value, effective_from, state, changed_by, changed_as, changed_name, reason)
        values ($1, 'SET-14', '{"metode":["tunai","qris"],"provider":"mock","link_jam":24}', now(), 'active', $2, 'owner', 'Pemilik', 'Onboarding')`, [w.t, w.staffId]);
      const item = (await hn.admin.query(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'product', $2, $3) returning id`, [w.t, `PR-${++seq}`, w.staffId])).rows[0].id;
      await hn.admin.query(`insert into stock_items (tenant_id, catalog_item_id, unit, created_by, updated_by) values ($1, $2, 'botol', $3, $3)`, [w.t, item, w.staffId]);
    };
    // tenant B also has a consent text, photo consent text, a planned shift and an active service nobody may do
    const first = async (w: typeof a) => {
      await hn.admin.query(`insert into consent_texts (tenant_id, purpose, version, body, effective_from, created_by, created_as, created_at) values ($1, 'care_notice', 1, 'Teks contoh sintetis', clock_timestamp(), $2, 'owner', now())`, [w.t, w.staffId]);
      await hn.admin.query(`insert into consent_texts (tenant_id, purpose, version, body, effective_from, created_by, created_as, created_at) values ($1, 'clinical_photo', 1, 'Teks foto sintetis', clock_timestamp(), $2, 'owner', now())`, [w.t, w.staffId]);
      await hn.admin.query(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, (now() at time zone 'Asia/Jakarta')::date + 1, '09:00', '17:00', 'work', $3)`, [w.t, w.branch, w.staffId]);
    };
    await first(b);
    await confirm(b);
    expect(await keys()).toEqual(["pajak", "metode-bayar", "katalog", "barang", "teks-persetujuan", "teks-foto", "jadwal", "br-jam", "br-ruang", "br-layanan", "br-staf", "br-izin"]);
    expect(JSON.stringify(await a.as())).not.toContain(b.branch);
    // A shift of last week does not satisfy shiftsPlanned (row 7c; seed past shift with roster triggers off, as rosters.test.ts).
    await hn.admin.query(`alter table staff_shifts disable trigger staff_shifts_guard`);
    await hn.admin.query(`alter table staff_shifts disable trigger staff_shifts_check_ins`);
    try {
      await hn.admin.query(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, (now() at time zone 'Asia/Jakarta')::date - 7, '09:00', '17:00', 'work', $3)`, [a.t, a.branch, a.staffId]);
    } finally {
      await hn.admin.query(`alter table staff_shifts enable always trigger staff_shifts_guard`);
      await hn.admin.query(`alter table staff_shifts enable always trigger staff_shifts_check_ins`);
    }
    expect(await keys()).toContain("jadwal");
    // A service waiting for approval changes the katalog item text and href (row 6).
    const pendSvc = (await hn.admin.query(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', 'PEND-1', $2) returning id`, [a.t, a.staffId])).rows[0].id as string;
    const pendAp = (await hn.admin.query(`insert into approvals (tenant_id, type, subject_kind, subject_id, request_reason, state, requested_by, requested_as) values ($1, 'catalog_clinical_review', 'catalog_version', gen_random_uuid(), 'Uji menunggu', 'pending', $2, 'owner') returning id`, [a.t, a.staffId])).rows[0].id as string;
    await hn.admin.query(`insert into catalog_versions (tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, contraindications, reason, created_by, created_as, approval_id)
      values ($1, $2, 1, 'pending_review', 'Layanan Menunggu', 'taxable_service', 'Jasa estetika non-medis', 100000, '-', 'Menunggu', $3, 'owner', $4)`, [a.t, pendSvc, a.staffId, pendAp]);
    expect((await a.as()).find((i) => i.key === "katalog")).toMatchObject({
      text: "1 layanan menunggu persetujuan, belum bisa dipakai",
      href: "/persetujuan",
    });
    await confirm(a);
    expect(await keys()).toEqual(["katalog", "golongan-produk", "teks-persetujuan", "teks-foto", "jadwal", "br-jam", "br-ruang", "br-layanan", "br-staf", "br-izin", "br-stok"]);
    await first(a);
    expect(await keys()).toEqual(["katalog", "golongan-produk", "br-jam", "br-ruang", "br-layanan", "br-staf", "br-izin", "br-stok"]);
    // a treatment that uses material asks for a treatment-room depot in the branch; a gudang or another clinic's depot does not answer it
    const svc = (await hn.admin.query(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', 'SVC-1', $2) returning id`, [a.t, a.staffId])).rows[0].id;
    const ver = (await hn.admin.query(`insert into catalog_versions (tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, material_formula, contraindications, reason, created_by, created_as)
      values ($1, $2, 1, 'active', 'Facial Sintetis', 'taxable_service', 'Jasa estetika non-medis', 100000, '[{"item":"Krim","qty":2.5,"unit":"gram"}]', '-', 'Seed', $3, 'owner') returning id`, [a.t, svc, a.staffId])).rows[0].id;
    const depot = (w: typeof a, kind: string) => hn.admin.query(`insert into depots (tenant_id, branch_id, name, kind) values ($1, $2, $3, $3)`, [w.t, w.branch, kind]);
    await depot(b, "ruang");
    expect(await keys()).toContain("br-depot");
    await depot(a, "ruang");
    expect(await keys()).not.toContain("br-depot");
    // A consultation room does not answer a branch service that requires a treatment room (row 7a).
    await hn.admin.query(`insert into branch_services (tenant_id, branch_id, item_id) values ($1, $2, $3)`, [a.t, a.branch, svc]);
    await hn.admin.query(`insert into service_resources (tenant_id, version_id, kind, code, required) values ($1, $2, 'room', 'treatment', true)`, [a.t, ver]);
    await hn.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Konsultasi 1', 'consultation')`, [a.t, a.branch]);
    await hn.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Tindakan B', 'treatment')`, [b.t, b.branch]);
    expect((await a.as()).find((i) => i.key === `${a.branch}-ruang-jenis`)).toMatchObject({
      text: "Belum ada ruang tindakan, padahal layanan cabang ini memerlukannya",
      href: `/pengaturan/cabang/${a.branch}#ruang`,
    });
    await hn.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Tindakan 1', 'treatment')`, [a.t, a.branch]);
    expect(await keys()).not.toContain("br-ruang-jenis");
  });
});
