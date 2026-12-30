// "Persiapan klinik" on the Owner home (GAP-17; DEC-156 (5): onboarding confirms Klinik & Cabang, Pajak, Uang & Kasir and Jadwal &
// Booking, the rest run on their researched defaults). What is still missing before the clinic goes live, each with a link; the card
// hides when nothing is missing. Read-only, Owner only (data.ts gates the role), no new setting: it reuses the Admin Pusat setup model
// (PR-33g assessBranch over readBranchFacts) and adds the clinic-level facts the Owner confirms. Every fact is read under RLS as the
// owner, each under its own savepoint (guard.ts): a fact that cannot be read is left out, never reported as missing.
import type pg from "pg";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { type BranchFacts, readBranchFacts } from "../admin-pusat/load";
import { assessBranch, type Raw } from "../admin-pusat/model";
import { ROOM_LABEL } from "../../pengaturan/cabang/labels";
import { clinicalValuesOpen } from "../../../../modules/treatment/adopt-values";
import { openLines, type ValuesOpen } from "../../../../modules/treatment/starting-values";
import { rulesOpen } from "../../../../modules/pharmacy/cosmetics";
import { guarded } from "./guard";

// href absent = the Owner cannot open the page that fixes it (stock is Pharmacist / Purchasing work); the text says who does it.
// group: the subject (clinic-wide items) or the branch it belongs to, so the branch name is said once, not on every row.
export type SetupItem = { key: string; group: string; text: string; href?: string };
const MONEY = "Pajak dan uang";
const SERVICE = "Layanan dan stok";
const START = "Sebelum pasien pertama";
const nf = new Intl.NumberFormat("id-ID");
export type SetupFacts = {
  branch: BranchFacts | null;
  taxProfileSet: boolean | null; // a tax profile change exists (SET-39; tax_profile_changes, owner reads under RLS)
  paymentMethodsConfirmed: boolean | null; // SET-14 saved at least once (not only the default)
  stockItems: number | null; // active stock items
  branchesWithStock: string[] | null; // branches with any stock movement (opening stock received)
  branchesWithoutRoomDepot?: string[] | null; // a treatment uses material, and the branch has no treatment-room depot to issue it to
  servicesWaiting?: number | null; // services with a version pending review while none is active yet
  servicesWithoutStaff?: number | null; // active services whose version in force names nobody who may do them: they are sold but cannot start
  roomsMissing?: { branchId: string; kind: string }[] | null; // required room kinds of offered active services missing from the branch
  careTextPublished?: boolean | null; // the text a patient agrees to at registration (consent_texts, care_notice)
  photoTextPublished?: boolean | null; // the text a patient agrees to before clinical photos (consent_texts, clinical_photo)
  clinical?: ValuesOpen[] | null; // the clinical numbers each branch's responsible doctor has not confirmed yet (0344)
  productRules?: { started: boolean; products: number; incomplete: number } | null; // the start date of the product group rules (P20, 0328)
  shiftsPlanned?: boolean | null; // a work shift exists from today (Asia/Jakarta) onward: without one no time is free to book
};

export function setupItems(f: SetupFacts): SetupItem[] {
  const items: SetupItem[] = [];
  if (f.taxProfileSet === false) items.push({ key: "pajak", group: MONEY, text: "Profil pajak (NPWP, status PKP) belum diisi", href: "/pengaturan/pajak" });
  if (f.paymentMethodsConfirmed === false) items.push({ key: "metode-bayar", group: MONEY, text: "Metode bayar belum dikonfirmasi", href: "/pengaturan/uang#SET-14-t" });
  const b = f.branch;
  const hasStockActor = !b || b.staff.some((s) => s.active && s.roles.some((r) => r.role === "pharmacist" || r.role === "purchasing"));
  const stockBracket = hasStockActor
    ? `(${ROLE_LABEL.pharmacist} atau ${ROLE_LABEL.purchasing})`
    : `(undang dulu ${ROLE_LABEL.pharmacist} atau ${ROLE_LABEL.purchasing})`;
  const stockHref = hasStockActor ? undefined : "/staf";
  if (b && b.activeServiceIds.length === 0) {
    const waiting = f.servicesWaiting ?? 0;
    items.push(
      waiting > 0
        ? { key: "katalog", group: SERVICE, text: `${nf.format(waiting)} layanan menunggu persetujuan, belum bisa dipakai`, href: "/persetujuan" }
        : { key: "katalog", group: SERVICE, text: "Katalog layanan masih kosong", href: "/layanan" },
    );
  }
  if ((f.servicesWithoutStaff ?? 0) > 0) items.push({ key: "pelaksana", group: SERVICE, text: `${nf.format(f.servicesWithoutStaff!)} layanan belum punya staf yang boleh mengerjakannya`, href: "/layanan" });
  if (f.stockItems === 0) items.push({ key: "barang", group: SERVICE, text: `Barang stok belum didaftarkan ${stockBracket}`, ...(stockHref ? { href: stockHref } : {}) });
  if (f.productRules && !f.productRules.started && f.productRules.products > 0) items.push({ key: "golongan-produk", group: SERVICE, text: "Tanggal mulai aturan golongan produk belum ditetapkan (Apoteker)", href: "/stok/golongan" });
  if (f.careTextPublished === false) items.push({ key: "teks-persetujuan", group: START, text: "Teks persetujuan pasien belum diterbitkan", href: "/privasi" });
  if (f.photoTextPublished === false) items.push({ key: "teks-foto", group: START, text: "Teks persetujuan foto klinis belum diterbitkan", href: "/privasi" });
  if (f.shiftsPlanned === false) items.push({ key: "jadwal", group: START, text: "Jadwal kerja staf belum diisi untuk hari ini dan seterusnya", href: "/jadwal-staf" });
  // The responsible doctor of the branch does it: the Owner cannot open that page, so the row has no link.
  const several = (f.clinical?.length ?? 0) > 1;
  for (const o of f.clinical ?? []) for (const l of openLines(o)) items.push({ key: `${o.branch_id}-klinis-${l.key}`, group: "Persiapan klinis", text: `${several ? `${o.branch}: ` : ""}${l.text.replace(/\.$/, "")} (dokter penanggung jawab)` });
  if (!b) return items;
  const raw: Raw = { ...b, invitationsPending: 0, approvalsPending: [], roleRequestsPending: [] };
  const hasCentralCs = b.staff.some((s) => s.active && s.roles.some((r) => r.role === "central_cs"));
  for (const br of b.branches) {
    for (const i of assessBranch(raw, br).issues) items.push({ key: `${br.id}-${i.key}`, group: br.name, text: i.text, href: i.href });
    const missingRooms = (b.rooms[br.id] ?? 0) > 0
      ? [...new Set((f.roomsMissing ?? []).filter((r) => r.branchId === br.id).map((r) => r.kind))]
      : [];
    if (missingRooms.length > 0) {
      const labels = missingRooms.map((k) => (ROOM_LABEL[k] ?? k).toLowerCase()).join(" dan ");
      items.push({ key: `${br.id}-ruang-jenis`, group: br.name, text: `Belum ada ${labels}, padahal layanan cabang ini memerlukannya`, href: `/pengaturan/cabang/${br.id}#ruang` });
    }
    const here = b.staff.filter((s) => s.active && s.roles.some((r) => r.branchIds.includes(br.id)));
    if (here.length > 0) {
      const hasFrontDesk = hasCentralCs || here.some((s) => s.roles.some((r) => r.role === "fo_cashier" && r.branchIds.includes(br.id)));
      const hasDoctor = here.some((s) => s.roles.some((r) => r.role === "doctor" && r.branchIds.includes(br.id)));
      const missingRoles = [
        !hasFrontDesk && `${ROLE_LABEL.fo_cashier} untuk mendaftarkan pasien`,
        !hasDoctor && `${ROLE_LABEL.doctor} untuk memeriksa pasien`,
      ].filter((x): x is string => Boolean(x));
      if (missingRoles.length > 0) items.push({ key: `${br.id}-peran`, group: br.name, text: `Belum ada ${missingRoles.join(" dan ")}`, href: "/staf" });
    }
    if ((f.stockItems ?? 0) > 0 && f.branchesWithStock && !f.branchesWithStock.includes(br.id)) {
      items.push({ key: `${br.id}-stok`, group: br.name, text: `Stok awal belum diisi ${stockBracket}`, ...(stockHref ? { href: stockHref } : {}) });
    }
    if (f.branchesWithoutRoomDepot?.includes(br.id)) {
      items.push({ key: `${br.id}-depot`, group: br.name, text: `Depot ruang tindakan belum dibuat, jadi bahan tindakan belum bisa disiapkan ${stockBracket}`, ...(stockHref ? { href: stockHref } : {}) });
    }
  }
  return items;
}

// Groups in order of first appearance: clinic-wide subjects first, then one per branch.
export function setupGroups(items: readonly SetupItem[]): { title: string; items: SetupItem[] }[] {
  const groups = new Map<string, SetupItem[]>();
  for (const i of items) groups.set(i.group, [...(groups.get(i.group) ?? []), i]);
  return [...groups].map(([title, list]) => ({ title, items: list }));
}

export async function readOwnerSetup(db: pg.ClientBase, now: Date = new Date()): Promise<SetupItem[]> {
  const one = async <T>(what: string, sql: string, pick: (r: Record<string, unknown>) => T) =>
    guarded(db, `setup:${what}`, async () => pick((await db.query(sql)).rows[0]));
  const facts: SetupFacts = {
    branch: await guarded(db, "setup:branches", () => readBranchFacts(db, now)),
    // A plain read, not tax_profile_get(): that reader takes the tenant actor lock to the end of the page transaction and computes turnover.
    taxProfileSet: await one("tax", `select exists (select 1 from tax_profile_changes) as v`, (r) => r.v as boolean),
    paymentMethodsConfirmed: await one("set14",
      `select exists (select 1 from setting_versions where key = 'SET-14' and branch_id is null and state in ('active', 'superseded')) as v`, (r) => r.v as boolean),
    stockItems: await one("stock-items", `select count(*)::int as v from stock_items where active`, (r) => r.v as number),
    branchesWithStock: await guarded(db, "setup:stock", async () =>
      (await db.query(`select b.id from branches b where exists (select 1 from stock_movements m where m.tenant_id = b.tenant_id and m.branch_id = b.id)`))
        .rows.map((r) => r.id as string)),
    branchesWithoutRoomDepot: await guarded(db, "setup:room-depot", async () =>
      (await db.query(`select b.id from branches b where not exists (select 1 from depots d where d.tenant_id = b.tenant_id and d.branch_id = b.id and d.kind = 'ruang' and d.active)
        and exists (select 1 from catalog_versions v where v.tenant_id = b.tenant_id and v.state = 'active' and jsonb_array_length(v.material_formula) > 0)`))
        .rows.map((r) => r.id as string)),
    servicesWaiting: await one("services-waiting",
      `select count(distinct v.item_id)::int as v from catalog_versions v join catalog_items i on i.tenant_id = v.tenant_id and i.id = v.item_id where i.kind = 'service' and v.state = 'pending_review'`,
      (r) => r.v as number),
    servicesWithoutStaff: await one("performers", `select count(*)::int as v from catalog_versions v join catalog_items i on i.tenant_id = v.tenant_id and i.id = v.item_id
      where i.kind = 'service' and v.state = 'active' and not exists (select 1 from service_staff_eligibility e where e.tenant_id = v.tenant_id and e.version_id = v.id)`, (r) => r.v as number),
    roomsMissing: await guarded(db, "setup:room-kinds", async () =>
      (await db.query<{ branch_id: string; kind: string }>(
        `select distinct bs.branch_id, sr.code as kind
           from branch_services bs
           join catalog_versions v on v.tenant_id = bs.tenant_id and v.item_id = bs.item_id and v.state = 'active'
           join service_resources sr on sr.tenant_id = v.tenant_id and sr.version_id = v.id and sr.kind = 'room' and sr.required
          where not exists (select 1 from rooms r where r.tenant_id = bs.tenant_id and r.branch_id = bs.branch_id and r.is_active and r.kind = sr.code)
          order by bs.branch_id, sr.code`,
      )).rows.map((r) => ({ branchId: r.branch_id, kind: r.kind }))),
    careTextPublished: await one("care-text", `select exists (select 1 from consent_texts where purpose = 'care_notice') as v`, (r) => r.v as boolean),
    photoTextPublished: await one("photo-text", `select exists (select 1 from consent_texts where purpose = 'clinical_photo') as v`, (r) => r.v as boolean),
    clinical: await guarded(db, "setup:clinical", () => clinicalValuesOpen(db)),
    productRules: await guarded(db, "setup:product-rules", () => rulesOpen(db)),
    shiftsPlanned: await one("shifts", `select exists (select 1 from staff_shifts where kind = 'work' and shift_date >= (now() at time zone 'Asia/Jakarta')::date) as v`, (r) => r.v as boolean),
  };
  return setupItems(facts);
}
