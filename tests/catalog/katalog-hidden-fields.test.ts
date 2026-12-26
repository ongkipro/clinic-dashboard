// P12 (katalog and layanan forms by kind): a field the form does not show for an item's kind, or keeps in a closed group, is saved with
// its stored value. The real form is rendered from the stored version, its fields posted to the real action and database, and every
// column of the new version is compared with the old one. catalog_publish empties what it is not given, so a field left out is lost.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ context: null as unknown, app: null as unknown, pastMidnight: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: vi.fn((to: string) => { throw new Error(`to ${to}`); }), usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("../../src/modules/catalog/prices/prices", async (load) => {
  const real = await load<typeof import("../../src/modules/catalog/prices/prices")>();
  return { ...real, effectiveFromDate: async (...a: Parameters<typeof real.effectiveFromDate>) => (io.pastMidnight ? "backdated" as const : real.effectiveFromDate(...a)) };
});
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({ kind: "ok", active: { context: io.context } })),
  appPool: vi.fn(async () => io.app),
}));

import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { type CatalogFields, itemVersions, publish, serviceRows, type VersionRow } from "../../src/modules/catalog/catalog";
import { type ActingContext, assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { renderedContext } from "../../src/modules/org/context/context";
import { createHarness, type Harness, testPool } from "../rls/harness";

const { VersionForm } = await import("../../src/app/(app)/katalog/forms");
const { publishAction } = await import("../../src/app/(app)/katalog/actions");
const { ServiceForm } = await import("../../src/app/(app)/layanan/forms");
const { outsideLimits } = await import("../../src/app/(app)/katalog/limits");
const { publishServiceAction } = await import("../../src/app/(app)/layanan/actions");

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let OWN: ActingContext;
let FH: ActingContext;
let PH: ActingContext;
let MGR: ActingContext;
const as = <R>(c: ActingContext, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, c, fn);

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Katalog Sintetis', 'emkm')`, [tenantId]);
  const branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'K1', 'K1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  const person = async (role: Role, b?: string) => {
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`tersembunyi-${role}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf ${role}` });
    const rid = await assignRole(h.admin, { tenantId, staffId, role });
    if (b) await assignBranch(h.admin, { tenantId, staffRoleId: rid, branchId: b });
    return resolveContext(app, acc, { tenantId, actingRole: role, activeBranchId: b });
  };
  OWN = await person("owner");
  FH = await person("facility_head", branch);
  PH = await person("pharmacist", branch);
  MGR = await person("manager", branch);
  io.context = OWN;
  io.app = app;
});
afterAll(async () => {
  await owner?.end();
  await app?.end();
  await h?.close();
});

const text = (s: string) => s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** What a browser posts of this markup: the named inputs (a box only when ticked) and textareas, in order. */
function posted(html: string): FormData {
  const f = new FormData();
  for (const m of html.matchAll(/<input\b([^>]*)>|<textarea\b([^>]*)>([^<]*)<\/textarea>/g)) {
    const attrs = m[1] ?? m[2];
    const at = (k: string) => { const v = new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(attrs)?.[1]; return v === undefined ? undefined : text(v); };
    const name = at("name");
    if (!name || /\sdisabled=""/.test(attrs)) continue;
    if (at("type") === "checkbox" && !/\schecked=""/.test(attrs)) continue;
    f.append(name, m[2] === undefined ? at("value") ?? "" : text(m[3]));
  }
  return f;
}
// A type="text" field a person can see, by name.
const shown = (html: string, name: string) => new RegExp(`<input[^>]*name="${name}"[^>]*>`).exec(html)?.[0].includes('type="hidden"') === false;

const FULL: CatalogFields = {
  name: "Item Lengkap", tax_category: "taxable_goods", tax_basis: "Barang kena pajak", normal_price: 1_250_000, control_count: 2, control_validity_days: 14,
  booking_dp_enabled: true, booking_dp_amount: 75_000, min_dp_pct: 30, installments_allowed: true, validity_days: 90, commission_scope: ["closing_bc", "performer"],
  indications: "Kulit kering & \"sensitif\"", contraindications: "Alergi", consent_template: "Saya setuju.", delegation: "Perawat",
};
async function stored(itemId: string): Promise<VersionRow> {
  return (await as(OWN, (db) => itemVersions(db, itemId))).find((v) => v.state === "active")!;
}
async function create(kind: "service" | "product" | "package", code: string, fields: CatalogFields) {
  const r = await as(OWN, (db) => publish(db, { kind, code }, fields, "Item baru"));
  if (r.approvalId) await as(FH, (db) => decideApproval(db, r.approvalId!, true));
  if (r.materialsApprovalId) await as(PH, (db) => decideApproval(db, r.materialsApprovalId!, true));
  return r.itemId;
}
// Everything a version holds except what every new version has of its own.
const OWN_FACTS = ["id", "version", "reason", "createdAt", "createdBy", "createdAs", "approvalId", "materialsApprovalId", "decidedAt", "referencedAt", "state"];
const facts = (v: VersionRow) => Object.fromEntries(Object.entries(v).filter(([k]) => !OWN_FACTS.includes(k)));
const s = (n: number | null) => (n === null ? "" : String(n));
const common = (a: VersionRow) => ({
  name: a.name, tax_category: a.taxCategory, tax_basis: a.taxBasis, normal_price: String(a.normalPrice), control_count: String(a.controlCount), control_validity_days: s(a.controlValidityDays),
  booking_dp_enabled: a.bookingDpEnabled, booking_dp_amount: s(a.bookingDpAmount), min_dp_pct: s(a.minDpPct), installments_allowed: a.installmentsAllowed, validity_days: s(a.validityDays),
  commission_scope: a.commissionScope, indications: a.indications ?? "", contraindications: a.contraindications ?? "", consent_template: a.consentTemplate ?? "", delegation: a.delegation ?? "",
});
const itemForm = (itemId: string, kind: string, a: VersionRow, canSeeClinical = true) => {
  const initial = common(a);
  return renderToStaticMarkup(createElement(VersionForm, { ctx: renderedContext(OWN), itemId, seen: a.version, kind, initial, canSeeClinical, cancelHref: "/katalog",
    clinicalActive: { indications: initial.indications, contraindications: initial.contraindications, consent_template: initial.consent_template, delegation: initial.delegation } }));
};

describe("saving an item keeps every value its form does not show", () => {
  it.each([
    ["product", ["validity_days", "min_dp_pct", "control_count", "control_validity_days", "booking_dp_amount"]],
    ["service", ["validity_days", "min_dp_pct"]],
    ["package", []],
  ] as const)("katalog, %s: hidden %j", async (kind, hidden) => {
    const itemId = await create(kind, `HID-${kind.toUpperCase()}`, FULL);
    const before = await stored(itemId);
    const html = itemForm(itemId, kind, before);
    for (const k of ["validity_days", "min_dp_pct", "control_count", "control_validity_days", "booking_dp_amount"]) expect(shown(html, k), k).toBe(!(hidden as readonly string[]).includes(k));
    const f = posted(html);
    f.set("normal_price", "1.300.000");
    f.set("reason", "Harga naik");
    await expect(publishAction({}, f)).rejects.toThrow(`to /katalog/${itemId}`);
    const after = await stored(itemId);
    expect(after.version).toBe(before.version + 1);
    expect(facts(after)).toEqual({ ...facts(before), normalPrice: 1_300_000 });
  });

  // N12: a new package holds no sessions and cannot be sold, so its contents come next for the two roles that fill it.
  it("a new package leads to its contents, any other new item to its own page; the manager, who cannot fill it, to the package", async () => {
    const base = { ...common({ taxCategory: "exempt_medical", taxBasis: "Jasa medis", name: "Baru", normalPrice: 900_000, controlCount: 0, controlValidityDays: null, bookingDpEnabled: false, bookingDpAmount: null,
      minDpPct: null, installmentsAllowed: false, validityDays: null, commissionScope: [], indications: null, contraindications: null, consentTemplate: null, delegation: null } as unknown as VersionRow), booking_dp_enabled: "", installments_allowed: "" };
    const fresh = (kind: string, code: string, ctx: ActingContext) => {
      const f = new FormData();
      for (const [k, v] of Object.entries(base)) if (typeof v === "string") f.set(k, v);
      for (const [k, v] of Object.entries({ kind, code, reason: "Item baru" })) f.set(k, v);
      for (const [k, v] of posted(renderToStaticMarkup(createElement(VersionForm, { ctx: renderedContext(ctx), itemId: null, kind, initial: { ...common({ commissionScope: [] } as unknown as VersionRow), name: "", normal_price: "" }, canSeeClinical: true, cancelHref: "/katalog",
        clinicalActive: { indications: "", contraindications: "", consent_template: "", delegation: "" } }))).entries()) if (k.startsWith("ctx_")) f.set(k, v as string);
      return f;
    };
    const versionOf = async (code: string) => (await h.admin.query("select v.id, v.item_id from catalog_versions v join catalog_items i on i.id = v.item_id where i.code = $1", [code])).rows[0];
    const to = (f: FormData) => publishAction({}, f).then((s) => s.error ?? "stayed", (e: Error) => e.message);
    const pkg = await to(fresh("package", "BARU-PKT", OWN));
    expect(pkg).toBe(`to /kasir/paket-saldo/isi-paket?versi=${(await versionOf("BARU-PKT")).id}`);
    // The second click, or a retry after a lost answer: one package, and the answer says where to look before another code is made.
    expect(await to(fresh("package", "BARU-PKT", OWN))).toMatch(/^Kode ini sudah dipakai\. Bila Anda baru saja menyimpannya/);
    expect((await h.admin.query("select count(*)::int n from catalog_versions v join catalog_items i on i.id = v.item_id where i.code = 'BARU-PKT'")).rows[0].n).toBe(1);
    expect(await to(fresh("product", "BARU-PRD", OWN))).toBe(`to /katalog/${(await versionOf("BARU-PRD")).item_id}`);
    io.context = MGR;
    try {
      expect(await to(fresh("package", "BARU-MGR", MGR))).toBe(`to /katalog/${(await versionOf("BARU-MGR")).item_id}`);
    } finally {
      io.context = OWN;
    }
  });

  it("a package is not sold for Rp0, new or edited (A10-03)", async () => {
    const free = { ...FULL, booking_dp_enabled: false, booking_dp_amount: null, normal_price: 0 };
    await expect(as(OWN, (db) => publish(db, { kind: "package", code: "PKT-NOL" }, free, "Item baru"))).rejects.toMatchObject({ code: "ERR_INVALID_INPUT", reason: "package_price" });
    const itemId = await create("package", "PKT-HARGA", { ...FULL, booking_dp_enabled: false, booking_dp_amount: null });
    const f = posted(itemForm(itemId, "package", await stored(itemId)));
    f.set("normal_price", "0");
    f.set("reason", "Digratiskan");
    const r = await publishAction({}, f);
    expect(r.fields).toEqual({ normal_price: "Lebih dari Rp0." });
    expect((await stored(itemId)).normalPrice).toBe(1_250_000);
  });
  it("positive control: a field that is not posted is lost, so the comparison above would see it", async () => {
    const itemId = await create("product", "HID-KONTROL", { ...FULL, indications: null, contraindications: null, consent_template: null, delegation: null });
    const before = await stored(itemId);
    const f = posted(itemForm(itemId, "product", before));
    f.delete("validity_days");
    f.set("reason", "Tanpa masa berlaku");
    await expect(publishAction({}, f)).rejects.toThrow("to /katalog/");
    expect((await stored(itemId)).validityDays).toBeNull();
  });

  it("layanan: the closed groups and the package fields are posted as stored", async () => {
    const itemId = await create("service", "HID-LAYANAN", { ...FULL, category: "facial", prep_min: 5, treatment_min: 40, buffer_min: 10, online_bookable: true, aftercare_text: "Hindari matahari", before_text: "Jangan lulur", before_days: 7, recall_after_days: 60,
      resources: [{ kind: "room", code: "treatment" }], eligibility: [{ role: "doctor", mode: "performs" }], material_formula: [{ material: "Gel", qty: 2.5, unit: "ml" }] } as CatalogFields);
    const before = await stored(itemId);
    const rows = await as(OWN, (db) => serviceRows(db, before.id));
    const recipe = before.materialFormula as { material: string; qty: number; unit: string }[];
    expect(recipe).toHaveLength(1);
    const initial = { ...common(before), aftercare_text: before.aftercareText ?? "", before_text: before.beforeText ?? "", before_days: s(before.beforeDays), category: before.category ?? "", prep_min: s(before.prepMin), treatment_min: s(before.treatmentMin), buffer_min: s(before.bufferMin),
      recall_after_days: s(before.recallAfterDays), online_bookable: before.onlineBookable, resources: rows.resources.map((r) => `${r.kind}:${r.code}`), eligibility: rows.eligibility, recipe };
    const html = renderToStaticMarkup(createElement(ServiceForm, { ctx: renderedContext(OWN), itemId, seen: before.version, initial, staff: [], cancelHref: "/layanan",
      baseline: { clinical: { indications: initial.indications, contraindications: initial.contraindications, consent_template: initial.consent_template, delegation: initial.delegation, aftercare_text: initial.aftercare_text, before_text: initial.before_text, before_days: initial.before_days }, eligibility: rows.eligibility, recipe } }));
    expect(html.match(/<details/g)?.length).toBeGreaterThanOrEqual(4);
    expect(html).not.toContain("<details open");
    expect(html).not.toContain("bhp_material_1"); // the stored rows only, no empty ones
    const f = posted(html);
    f.set("reason", "Tanpa perubahan lain");
    f.set("treatment_min", "45");
    await expect(publishServiceAction({}, f)).rejects.toThrow(`to /layanan/${itemId}`);
    const after = await stored(itemId);
    expect(after.version).toBe(before.version + 1);
    expect(facts(after)).toEqual({ ...facts(before), treatmentMin: 45 });
    const strip = (r: typeof rows) => ({ resources: r.resources.map((x) => `${x.kind}:${x.code}`), eligibility: r.eligibility.map((x) => `${x.role}:${x.mode}`) });
    expect(strip(await as(OWN, (db) => serviceRows(db, after.id)))).toEqual(strip(rows));
  });
});

describe("one number rule for catalog and branch prices (DEC-192)", () => {
  it("1.5 is refused at its field and saves nothing, never read as 15; what was typed and ticked comes back", async () => {
    const itemId = await create("product", "HID-ANGKA", { ...FULL, indications: null, contraindications: null, consent_template: null, delegation: null });
    const before = await stored(itemId);
    const f = posted(itemForm(itemId, "product", before));
    f.set("normal_price", "1.5");
    f.set("reason", "Salah ketik");
    const r = await publishAction({}, f);
    expect(r.error).toMatch(/^Harga normal: tulis angka bulat/);
    expect(Object.keys(r.fields ?? {})).toEqual(["normal_price"]);
    expect(r.values).toMatchObject({ normal_price: "1.5", commission_scope: "closing_bc\nperformer" });
    expect((await stored(itemId)).version).toBe(before.version);

    const { setPriceAction } = await import("../../src/app/(app)/katalog/harga-cabang/actions");
    const branch = (await as(OWN, (db) => db.query(`select id from branches limit 1`))).rows[0].id as string;
    const price = (v: string, key: string = crypto.randomUUID()) => { const p = posted(itemForm(itemId, "product", before)); for (const [k, x] of Object.entries({ key, branch, mode: "price", price: v, reason: "Harga cabang", from: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date()) })) p.set(k, x); return p; };
    expect((await setPriceAction({}, price("4.5"))).fields).toHaveProperty("price");
    expect((await setPriceAction({}, price("0"))).error).toMatch(/minimal Rp1/);
    expect((await setPriceAction({}, price("99999999999999999"))).error).toBe("Harga paling besar Rp1.000.000.000.000."); // names the limit, not "minimal Rp1"
    expect(await setPriceAction({}, price("450.000"))).toMatchObject({ ok: "Harga cabang tersimpan." });
    const rows = (await as(OWN, (db) => db.query(`select price::int as price from branch_prices where item_id = $1`, [itemId]))).rows;
    expect(rows).toEqual([{ price: 450_000 }]);
    // The answer got lost and the same sending comes again after somebody else changed the price: it does not put the old price back.
    const first = crypto.randomUUID();
    expect((await setPriceAction({}, price("500.000", first))).ok).toBeTruthy();
    expect((await setPriceAction({}, price("520.000"))).ok).toBeTruthy();
    io.pastMidnight = true; // the second sending arrives a day later: the stored answer, not "tanggal sudah lewat"
    expect((await setPriceAction({}, price("500.000", first))).ok).toBeTruthy();
    expect(await setPriceAction({}, price("510.000"))).toMatchObject({ fields: { from: expect.any(String) } });
    io.pastMidnight = false;
    expect((await as(OWN, (db) => db.query(`select price::int as price from branch_prices where item_id = $1 order by effective_from`, [itemId]))).rows.map((x) => x.price)).toEqual([450_000, 500_000, 520_000]);
    expect(await setPriceAction({}, price("530.000", first))).toMatchObject({ error: expect.stringMatching(/isi lain/), unknown: true });
  });
});

describe("a refusal names the field (limits.ts), by the database's own limits", () => {
  const OK: CatalogFields = { ...FULL, indications: null, contraindications: null, consent_template: null, delegation: null, prep_min: 0, treatment_min: 5, buffer_min: 0 };
  let n = 0;
  const save = (x: CatalogFields) => as(OWN, (db) => publish(db, { kind: "service", code: `BATAS-${++n}` }, x, "Uji batas"));

  it.each<[string, Partial<CatalogFields>]>([
    ["name", { name: "A" }], ["name", { name: "a".repeat(121) }], ["normal_price", { normal_price: 1_000_000_000_001 }], ["tax_basis", { tax_basis: "ab" }], ["tax_basis", { tax_basis: "a".repeat(301) }],
    ["control_count", { control_count: 21 }], ["control_count", { control_count: 0 }], ["control_validity_days", { control_validity_days: null }], ["control_validity_days", { control_validity_days: 366 }],
    ["booking_dp_amount", { booking_dp_amount: null }], ["booking_dp_amount", { booking_dp_amount: 0 }], ["booking_dp_amount", { booking_dp_amount: 1_250_000 }], ["booking_dp_amount", { booking_dp_amount: 1_250_001 }],
    ["min_dp_pct", { min_dp_pct: 101 }], ["validity_days", { validity_days: 29 }], ["validity_days", { validity_days: 1096 }],
    ["prep_min", { prep_min: 121 }], ["treatment_min", { treatment_min: 4 }], ["treatment_min", { treatment_min: 481 }], ["buffer_min", { buffer_min: 121 }],
    ["indications", { indications: "a".repeat(4001) }], ["contraindications", { contraindications: "a".repeat(4001) }], ["consent_template", { consent_template: "a".repeat(20_001) }],
    ["delegation", { delegation: "a".repeat(2001) }], ["aftercare_text", { aftercare_text: "a".repeat(4001) }],
  ])("%s %j: named here and refused by the database", async (field, wrong) => {
    expect(Object.keys(outsideLimits({ ...OK, ...wrong })?.fields ?? {})).toEqual([field]);
    await expect(save({ ...OK, ...wrong })).rejects.toMatchObject({ code: "ERR_INVALID_INPUT" });
  });

  it.each<[Partial<CatalogFields>]>([
    [{}], [{ name: "AB", tax_basis: "abc", control_count: 20, control_validity_days: 365, booking_dp_amount: 1_249_999, min_dp_pct: 100, validity_days: 1095, prep_min: 120, treatment_min: 480, buffer_min: 120 }],
    [{ name: "🌸".repeat(120), tax_basis: "a".repeat(300), normal_price: 1_000_000_000_000, control_count: 0, control_validity_days: null, booking_dp_enabled: false, booking_dp_amount: null, min_dp_pct: 0, validity_days: 30 }],
    [{ min_dp_pct: null, validity_days: null, aftercare_text: "a".repeat(4000), indications: "a".repeat(4000), consent_template: "a".repeat(20_000), delegation: "a".repeat(2000) }],
  ])("accepted by both at the edge (%#)", async (edge) => {
    expect(outsideLimits({ ...OK, ...edge })).toBeNull();
    await expect(save({ ...OK, ...edge })).resolves.toHaveProperty("itemId");
  });

  it("a product priced below its stored DP is refused at the DP field; an amount behind an unticked box is not read; a used code is named", async () => {
    const itemId = await create("product", "BATAS-DP", { ...OK, prep_min: undefined, treatment_min: undefined, buffer_min: undefined });
    const before = await stored(itemId);
    const f = posted(itemForm(itemId, "product", before));
    f.set("normal_price", "50.000");
    f.set("reason", "Harga turun");
    const r = await publishAction({}, f);
    expect(r).toMatchObject({ error: "DP booking (Rp75.000) harus di bawah harga normal (Rp50.000).", fields: { booking_dp_amount: expect.any(String) } });
    expect((await stored(itemId)).version).toBe(before.version);
    f.delete("booking_dp_enabled");
    f.set("booking_dp_amount", "7.5");
    await expect(publishAction({}, f)).rejects.toThrow(`to /katalog/${itemId}`);
    expect(await stored(itemId)).toMatchObject({ normalPrice: 50_000, bookingDpEnabled: false, bookingDpAmount: null });

    const again = posted(itemForm(itemId, "product", before));
    again.delete("item");
    for (const [k, v] of Object.entries({ kind: "product", code: "BATAS-DP", reason: "Item baru" })) again.set(k, v);
    expect(await publishAction({}, again)).toMatchObject({ fields: { code: "Sudah dipakai." } });
  });
});
