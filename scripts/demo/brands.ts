// HYG-AUDIT-104, local presentation demo only: three more clinic brands (1 tenant = 1 brand = 1 PT), each made through the
// vendor flows the console uses (Ajukan Demo, then Tenant Baru, the first-owner invitation approved by the Platform Owner and
// accepted, the processor agreement, onboarding, staff, catalog, credentials, go-live evidence and checklist, go-live) on its
// own past day under the demo clock, then run day by day by history.ts. Every name, address, number and email is invented
// (N9: fictional; no real clinic, person or company is meant).
import type { Role } from "../../src/auth/policy.ts";
import { decideApproval } from "../../src/modules/approvals/approvals.ts";
import { publish, type CatalogFields } from "../../src/modules/catalog/catalog.ts";
import { createDepot } from "../../src/modules/inventory/depots/depots.ts";
import { receiveCosted } from "../../src/modules/inventory/costing/costing.ts";
import { saveItem } from "../../src/modules/inventory/stock.ts";
import { createBranch, setHours, setServices, updateProfile as updateBranchProfile, upsertRoom } from "../../src/modules/org/branches/branches.ts";
import { decideCredential, recordCredential } from "../../src/modules/org/licences/licences.ts";
import { setPackageContents } from "../../src/modules/packages/packages.ts";
import { publishPublicSite, saveSiteSettings } from "../../src/modules/public-site/index.ts";
import { saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers.ts";
import { checklist, OPTIONAL_ITEMS, setChecklistItem } from "../../src/modules/vendor/checklist/checklist.ts";
import { advanceTenant, createTenant } from "../../src/modules/vendor/tenants/tenants.ts";
import { addDays } from "./history-plan.ts";
import { uploadSiteMedia } from "./images.ts";
import {
  acceptInvite,
  actorOf,
  CLINICAL_GO_LIVE_OBLIGATIONS,
  createStaff,
  OWNER_OPERATIONS_OBLIGATIONS,
  submitApplication,
  uploadAndApproveCompliance,
  type Actor,
  type CatalogEntry,
  type Ctx,
  type RosterWindow,
  type Tenant,
} from "./presentation.ts";

export type BrandSpec = {
  brand: string;
  legalName: string;
  tz: "Asia/Jakarta" | "Asia/Makassar";
  city: string;
  branches: { code: string; name: string; starts: string; ends: string; street: string }[];
  owner: { name: string; email: string };
  domain: string;
  staff: Partial<Record<Role, string>>;
  accent: string;
  monogram: string;
  slug: string;
  oneLine: string;
  goLiveDaysAgo: number;
  patientCode: string; // two digits: synthetic NIK and phone ranges of this brand
  prices: Record<string, number>;
  payLate?: boolean;
  feeChange?: { amount: number; reason: string };
};

const STAFF_ROLES: Role[] = ["manager", "facility_head", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist", "finance", "purchasing", "central_cs"];

export const BRANDS: BrandSpec[] = [
  {
    brand: "Klinik Kulit Sekar Ayu",
    legalName: "PT Sekar Ayu Estetika Nusantara",
    tz: "Asia/Jakarta",
    city: "Bandung",
    branches: [
      { code: "DGO", name: "Sekar Ayu Dago", starts: "09:00", ends: "13:30", street: "Jl. Ir. H. Juanda" },
      { code: "BBT", name: "Sekar Ayu Buah Batu", starts: "14:00", ends: "19:30", street: "Jl. Buah Batu" },
    ],
    owner: { name: "Ratna Sekarwati", email: "owner@sekar-ayu.test" },
    domain: "sekar-ayu.test",
    staff: {
      manager: "Yudha Prasetya",
      facility_head: "dr. Anindya Paramita",
      fo_cashier: "Rika Amalia",
      bc: "Shinta Larasati",
      doctor: "dr. Bagus Wiratama",
      nurse: "Ns. Desy Ratnasari",
      therapist: "Wening Kartika",
      pharmacist: "apt. Gilang Ramadhan",
      finance: "Novi Hapsari",
      purchasing: "Agus Setiadi",
      central_cs: "Mega Puspita",
    },
    accent: "#3E7C6B",
    monogram: "SA",
    slug: "sekar-ayu",
    oneLine: "Perawatan kulit dengan pendampingan dokter di Dago dan Buah Batu.",
    goLiveDaysAgo: 42,
    patientCode: "12",
    prices: { "SVC-KONSUL": 200_000, "SVC-FAC-GLOW": 550_000, "SVC-FAC-HYDRA": 650_000, "SVC-PEEL-BRIGHT": 500_000, "SVC-LASER-PICO": 1_600_000 },
  },
  {
    brand: "Klinik Estetika Bayu Lestari",
    legalName: "PT Bayu Lestari Klinik Indonesia",
    tz: "Asia/Jakarta",
    city: "Surabaya",
    branches: [{ code: "SBY", name: "Bayu Lestari Darmo", starts: "10:00", ends: "18:00", street: "Jl. Raya Darmo" }],
    owner: { name: "Dimas Arya Pratama", email: "owner@bayu-lestari.test" },
    domain: "bayu-lestari.test",
    staff: {
      manager: "Lukman Hakim",
      facility_head: "dr. Sinta Maharani",
      fo_cashier: "Fitria Andini",
      bc: "Olivia Kartini",
      doctor: "dr. Reza Mahendra",
      nurse: "Ns. Putu Ayuningtyas",
      therapist: "Rara Melati",
      pharmacist: "apt. Hanif Nugraha",
      finance: "Siti Rohmah",
      purchasing: "Bambang Sutejo",
      central_cs: "Dina Fauziah",
    },
    accent: "#B5793B",
    monogram: "BL",
    slug: "bayu-lestari",
    oneLine: "Klinik estetika keluarga di Darmo dengan evaluasi dokter sebelum tindakan.",
    goLiveDaysAgo: 35,
    patientCode: "13",
    prices: { "SVC-KONSUL": 225_000, "SVC-FAC-GLOW": 600_000, "SVC-FAC-HYDRA": 700_000, "SVC-PEEL-BRIGHT": 550_000, "SVC-LASER-PICO": 1_750_000 },
    feeChange: { amount: 750_000, reason: "Biaya server kontrak tahunan satu cabang (demo)" },
  },
  {
    brand: "Nirmala Derma Center",
    legalName: "PT Nirmala Derma Bali",
    tz: "Asia/Makassar",
    city: "Denpasar",
    branches: [
      { code: "RNN", name: "Nirmala Renon", starts: "10:00", ends: "13:00", street: "Jl. Raya Puputan" },
      { code: "KUT", name: "Nirmala Kuta", starts: "13:30", ends: "16:30", street: "Jl. Kartika Plaza" },
      { code: "UBD", name: "Nirmala Ubud", starts: "17:00", ends: "20:00", street: "Jl. Raya Ubud" },
    ],
    owner: { name: "Ni Luh Ayu Kartika", email: "owner@nirmala-derma.test" },
    domain: "nirmala-derma.test",
    staff: {
      manager: "I Made Suarjana",
      facility_head: "dr. Komang Ayu Lestari",
      fo_cashier: "Ni Kadek Sri Wahyuni",
      bc: "Luh Putu Diah",
      doctor: "dr. Gede Wirawan",
      nurse: "Ns. Ketut Ariani",
      therapist: "Ni Wayan Sukmawati",
      pharmacist: "apt. Putu Eka Saputra",
      finance: "Ni Nyoman Rai",
      purchasing: "I Wayan Darma",
      central_cs: "Kadek Ayu Pertiwi",
    },
    accent: "#2F5D8C",
    monogram: "ND",
    slug: "nirmala-derma",
    oneLine: "Perawatan kulit tropis dengan dokter estetika di Renon, Kuta dan Ubud.",
    goLiveDaysAgo: 28,
    patientCode: "14",
    prices: { "SVC-KONSUL": 250_000, "SVC-FAC-GLOW": 650_000, "SVC-FAC-HYDRA": 750_000, "SVC-PEEL-BRIGHT": 600_000, "SVC-LASER-PICO": 1_900_000 },
    payLate: true,
  },
];

const SERVICES: Record<string, { name: string; cat: string; prep: number; tx: number; buf: number; roles: Role[] }> = {
  "SVC-KONSUL": { name: "Konsultasi Dokter Estetika", cat: "consultation", prep: 5, tx: 20, buf: 5, roles: ["doctor"] },
  "SVC-FAC-GLOW": { name: "Facial Glow Signature", cat: "facial", prep: 10, tx: 45, buf: 10, roles: ["doctor", "nurse", "therapist"] },
  "SVC-FAC-HYDRA": { name: "Hydra Deep Cleansing", cat: "facial", prep: 10, tx: 45, buf: 10, roles: ["doctor", "nurse", "therapist"] },
  "SVC-PEEL-BRIGHT": { name: "Chemical Peeling Brightening", cat: "peeling_chemical", prep: 10, tx: 30, buf: 10, roles: ["doctor"] },
  "SVC-LASER-PICO": { name: "Pico Laser Rejuvenation", cat: "laser_non_ablative", prep: 15, tx: 30, buf: 15, roles: ["doctor"] },
};
const PRODUCTS: Record<string, { name: string; price: number; cost: number; unit: string }> = {
  "PRD-SUN-50": { name: "Sunscreen Fluid SPF 50", price: 175_000, cost: 85_000, unit: "tube" },
  "PRD-SERUM-C": { name: "Vitamin C Brightening Serum", price: 260_000, cost: 125_000, unit: "botol" },
  "PRD-WASH-G": { name: "Gentle Amino Facial Wash", price: 140_000, cost: 62_000, unit: "botol" },
  "PRD-MASK-HYD": { name: "Post-Treatment Calming Mask", price: 90_000, cost: 38_000, unit: "pcs" },
};

export const offsetOf = (tz: string) => (tz === "Asia/Makassar" ? "+08:00" : tz === "Asia/Jayapura" ? "+09:00" : "+07:00");

export type PreparedBrand = { spec: BrandSpec; tenant: Tenant; windows: RosterWindow[] };

// The prospect's demo request on the KlinikMu site, worked to jadi_tenant by the Platform Owner (the console has no link from
// an application to the tenant it became: Pengajuan Demo is bookkeeping beside Tenant Baru).
export async function requestDemo(ctx: Ctx, s: BrandSpec, ip: number): Promise<void> {
  await submitApplication(
    ctx,
    {
      name: s.owner.name,
      role: "owner",
      clinic: s.brand,
      city: s.city,
      branches: s.branches.length === 1 ? "1" : "2-3",
      whatsapp: `+628110000${s.patientCode}99`,
      email: s.owner.email,
      system: "Spreadsheet dan aplikasi kasir umum",
      notes: "Ingin melihat alur rekam medis, kasir dan paket untuk klinik kami.",
      consent: true,
    },
    ip,
    ["dihubungi", "demo", "penawaran", "jadi_tenant"],
  );
}

// Tenant Baru through go-live readiness (the tenant stays in onboarding until goLive): one past day, in order.
export async function prepareBrand(ctx: Ctx, s: BrandSpec, today: string): Promise<PreparedBrand> {
  const [first, ...more] = s.branches;
  const created = await createTenant(ctx.vendorPool, await ctx.vendor("vendor_onboarding"), {
    legalName: s.legalName,
    sak: "emkm",
    branchCode: first.code,
    branchName: first.name,
    timezone: s.tz,
    ownerName: s.owner.name,
    ownerEmail: s.owner.email,
  });
  if (!created.ok) throw new Error(`brands: createTenant(${s.brand}) failed: ${created.code} (${created.reason ?? "unknown"})`);
  const tenantId = created.data.tenant_id;
  const OWN = await acceptInvite(ctx, created.data.invitation_id, tenantId, s.owner.email, s.owner.name, s.brand);
  const t: Tenant = {
    id: tenantId,
    legalName: s.legalName,
    brand: s.brand,
    branches: [{ id: created.data.branch_id, code: first.code, name: first.name }],
    actors: { owner: OWN },
    services: new Map(),
    products: new Map(),
    packages: new Map(),
    patients: [],
  };
  await uploadAndApproveCompliance(ctx, t, OWN, "processor_agreement_signed", today);
  const onb = await advanceTenant(ctx.vendorPool, await ctx.vendor("vendor_onboarding"), tenantId, "onboarding", `Mulai onboarding ${s.brand}`);
  if (!onb.ok) throw new Error(`brands: advanceTenant(onboarding, ${s.brand}) failed: ${onb.code}`);

  // Branches, opening hours (08:00-21:00 local), one treatment room each.
  for (const b of more) {
    const id = await ctx.as(OWN, (db) => createBranch(db, { code: b.code, name: b.name, timezone: s.tz }));
    t.branches.push({ id, code: b.code, name: b.name });
  }
  const hours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "21:00" }));
  const rooms = new Map<string, string>();
  for (const b of t.branches) {
    await ctx.as(OWN, (db) => setHours(db, b.id, hours));
    rooms.set(b.id, await ctx.as(OWN, (db) => upsertRoom(db, b.id, { name: `Ruang Tindakan ${b.name}`, kind: "treatment" })));
  }

  // Staff: one account per role, branch-bound roles on every branch; only the owner's login goes into the credentials file.
  const all = t.branches.map((b) => b.id);
  let ip = 100 + BRANDS.indexOf(s) * 20;
  for (const role of STAFF_ROLES) {
    const email = `${role.replace(/_/g, "-")}@${s.domain}`;
    await createStaff(ctx, t, { role, email, displayName: s.staff[role] ?? role, branches: all, store: false, ip: `203.0.113.${ip++}` });
  }
  const FH = actorOf(t, "facility_head");
  const PH = actorOf(t, "pharmacist");
  const PUR = actorOf(t, "purchasing");

  // Practising credentials recorded by the owner and verified by the Penanggung Jawab Klinik (two people).
  const creds: [Actor, "dokter" | "perawat" | "apoteker" | "tenaga_kesehatan_lain", "sip" | "sipp" | "sipa"][] = [
    [actorOf(t, "doctor"), "dokter", "sip"],
    [actorOf(t, "nurse"), "perawat", "sipp"],
    [actorOf(t, "therapist"), "tenaga_kesehatan_lain", "sip"],
    [PH, "apoteker", "sipa"],
  ];
  for (const [a, profession, permit] of creds) {
    const tag = `${s.patientCode}-${a.role.slice(0, 3).toUpperCase()}`;
    const str = await ctx.as(OWN, (db) =>
      recordCredential(db, ctx.key(), a.staffId, { kind: "str", number: `STR-${tag}-2026`, issuer: "Konsil Kesehatan Indonesia", profession, validFrom: "2024-01-01", expiresOn: null }),
    );
    await ctx.as(FH, (db) => decideCredential(db, ctx.key(), str.credentialId, true, null));
    for (const [i, b] of t.branches.entries()) {
      const p = await ctx.as(OWN, (db) =>
        recordCredential(db, ctx.key(), a.staffId, {
          kind: permit,
          number: `${permit.toUpperCase()}-${tag}-${i + 1}-2026`,
          issuer: `Dinas Kesehatan Kota ${s.city}`,
          profession,
          branchId: b.id,
          validFrom: "2024-01-01",
          expiresOn: addDays(today, 365),
        }),
      );
      await ctx.as(FH, (db) => decideCredential(db, ctx.key(), p.credentialId, true, null), { branchId: b.id });
    }
  }

  // Catalog: five services, four products, one package, published with the Penanggung Jawab Klinik's approval.
  const publishApproved = async (kind: "service" | "product" | "package", code: string, fields: CatalogFields): Promise<CatalogEntry> => {
    const pub = await ctx.as(OWN, (db) => publish(db, { kind, code }, fields, `Katalog awal ${s.brand}`));
    if (pub.approvalId) await ctx.as(FH, (db) => decideApproval(db, pub.approvalId!, true, "Disetujui"));
    if (pub.materialsApprovalId) await ctx.as(PH, (db) => decideApproval(db, pub.materialsApprovalId!, true, "Formula bahan disetujui"));
    return { itemId: pub.itemId, versionId: pub.versionId, price: fields.normal_price, name: fields.name };
  };
  for (const [code, sv] of Object.entries(SERVICES)) {
    t.services.set(
      code,
      await publishApproved("service", code, {
        name: sv.name,
        tax_category: "exempt_medical",
        tax_basis: "Jasa medis estetika",
        normal_price: s.prices[code],
        category: sv.cat,
        prep_min: sv.prep,
        treatment_min: sv.tx,
        buffer_min: sv.buf,
        booking_dp_enabled: false,
        booking_dp_amount: null,
        commission_scope: ["closing_bc", "guiding_bc", "performer"],
        indications: `Indikasi klinis sintetis untuk ${sv.name}.`,
        consent_template: `Templat persetujuan tindakan ${sv.name}.`,
        delegation: sv.roles.length === 1 ? "Dokter" : "Dokter / Perawat / Terapis terlatih",
        aftercare_text: "Gunakan tabir surya SPF 30+ dan hindari paparan matahari langsung 48 jam.",
        eligibility: sv.roles.map((role) => ({ role, mode: "performs" })),
      } as CatalogFields),
    );
  }
  for (const [code, p] of Object.entries(PRODUCTS)) {
    t.products.set(
      code,
      await publishApproved("product", code, { name: p.name, tax_category: "taxable_goods", tax_basis: "Produk perawatan kulit", normal_price: p.price, commission_scope: ["closing_bc", "guiding_bc"] } as CatalogFields),
    );
  }
  const glow = t.services.get("SVC-FAC-GLOW")!;
  const pkg = await publishApproved("package", "PKG-GLOW-5", {
    name: "Paket Facial Glow 5 Sesi",
    tax_category: "exempt_medical",
    tax_basis: "Paket layanan estetika",
    normal_price: s.prices["SVC-FAC-GLOW"] * 4,
    installments_allowed: true,
    validity_days: 180,
  } as CatalogFields);
  await ctx.as(OWN, (db) => setPackageContents(db, ctx.key(), pkg.versionId, [{ serviceItemId: glow.itemId, count: 5 }]));
  t.packages.set("PKG-GLOW-5", pkg);
  for (const b of t.branches) await ctx.as(OWN, (db) => setServices(db, b.id, [...t.services.values()].map((x) => x.itemId)));

  // Stock: each branch's default depot (Gudang, made with the branch) takes the opening stock and serves dispensing; a room depot
  // for the first branch's treatment room; the products as stock items; the supplier.
  await ctx.as(PUR, (db) =>
      saveSupplier(db, ctx.key(), null, {
        name: `PT Distribusi Derma ${s.city}`,
        contactName: "Bagian Penjualan",
        phone: `+628110000${s.patientCode}88`,
        email: `order@distribusi-${s.slug}.test`,
        address: `Kawasan Pergudangan ${s.city}`,
        paymentTermsDays: 30,
        active: true,
      }),
  );
  await ctx.as(PH, (db) => createDepot(db, ctx.key(), { branchId: t.branches[0].id, name: `Depot Ruang ${t.branches[0].name}`, kind: "ruang", roomId: rooms.get(t.branches[0].id)! }), {
    branchId: t.branches[0].id,
  });
  for (const [code, p] of Object.entries(PRODUCTS)) {
    const si = await ctx.as(PH, (db) => saveItem(db, ctx.key(), null, { catalogItemId: t.products.get(code)!.itemId, unit: p.unit, storage: "ruang", highValue: false, active: true }));
    for (const b of t.branches) {
      await ctx.as(
        PH,
        (db) =>
          receiveCosted(db, ctx.key(), b.id, {
            itemId: si.itemId,
            batchNo: `${code.slice(4)}-${b.code}-01`,
            expiry: addDays(today, 365),
            quantity: code === "PRD-MASK-HYD" ? "30" : "12",
            reason: "stok_awal",
            unitCost: p.cost,
          }),
        { branchId: b.id },
      );
    }
  }

  // Go-live evidence (the six clinical obligations) and the onboarding checklist, then the rosters.
  for (const obl of CLINICAL_GO_LIVE_OBLIGATIONS) {
    const uploader = OWNER_OPERATIONS_OBLIGATIONS.has(obl) ? OWN : FH;
    await uploadAndApproveCompliance(ctx, t, uploader, obl, today, uploader === FH ? t.branches[0].id : undefined);
  }
  const onbCall = await ctx.vendor("vendor_onboarding");
  const items = await checklist(ctx.vendorPool, onbCall, tenantId);
  if (!items.ok) throw new Error(`brands: checklist(${s.brand}) failed: ${items.code}`);
  for (const item of items.data.items) {
    if (item.status !== "open") continue;
    const optional = OPTIONAL_ITEMS.includes(item.item);
    const set = await setChecklistItem(ctx.vendorPool, await ctx.vendor("vendor_onboarding"), tenantId, {
      branchId: item.branch_id,
      item: item.item,
      status: optional ? "not_applicable" : "done",
      note: optional ? "Belum dipakai di awal operasional" : "Diperiksa tim onboarding",
      ownerId: null,
    });
    if (!set.ok) throw new Error(`brands: setChecklistItem(${item.item}) failed: ${set.code}`);
  }
  const staffOf = (roles: Role[]) => roles.map((r) => actorOf(t, r).staffId);
  const windows: RosterWindow[] = t.branches.map((b, i) => ({
    branchId: b.id,
    starts: s.branches[i].starts,
    ends: s.branches[i].ends,
    staffIds: staffOf(i === 0 ? ["doctor", "nurse", "therapist", "fo_cashier", "bc"] : ["doctor", "nurse", "therapist"]),
  }));
  return { spec: s, tenant: t, windows };
}

// Go-live by the Platform Owner, then the clinic's public site (logo and hero: synthetic WebP) published by its owner.
export async function goLiveBrand(ctx: Ctx, p: PreparedBrand, today: string): Promise<void> {
  const { spec: s, tenant: t } = p;
  const live = await advanceTenant(ctx.vendorPool, await ctx.vendor("platform_owner"), t.id, "live", `Aktifkan ${s.brand} untuk operasional`);
  if (!live.ok) throw new Error(`brands: advanceTenant(live, ${s.brand}) failed: ${live.code} ${live.blocker ?? ""}`);
  const OWN = actorOf(t, "owner");
  await uploadAndApproveCompliance(ctx, t, OWN, "public_site_counsel", today);
  // Each branch's public profile (address, WhatsApp, the Penanggung Jawab Klinik), as the base seed sets its own: the site's
  // branch pages and legal pages print them.
  const from = new Date(Date.now() - 3_600_000).toISOString();
  const FH = actorOf(t, "facility_head");
  for (const [i, b] of t.branches.entries()) {
    await ctx.as(OWN, (db) =>
      updateBranchProfile(db, b.id, {
        publish_from: from,
        address: `${s.branches[i].street} No. ${10 + i}, ${s.city}`,
        whatsapp_number: `+628110000${s.patientCode}0${i + 1}`,
        responsible_staff_id: FH.staffId,
      }),
    );
  }
  await ctx.as(OWN, (db) =>
    saveSiteSettings(db, {
      slug: s.slug,
      brandName: s.brand,
      accentHex: s.accent,
      oneLine: s.oneLine,
      showTreatments: false,
      showBranches: true,
      showDoctors: false,
      tariffListAllowed: false,
    }),
  );
  await ctx.as(OWN, (db) => uploadSiteMedia(db, s.accent, s.monogram, s.slug));
  const published = await ctx.as(OWN, (db) => publishPublicSite(db));
  if (!published.ok) throw new Error(`brands: publishPublicSite(${s.brand}) refused: ${published.reason}`);
}
