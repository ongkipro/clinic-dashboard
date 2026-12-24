// "Persiapan klinik" on the Owner home (GAP-17; DEC-156 (5): onboarding confirms Klinik & Cabang, Pajak, Uang & Kasir and Jadwal &
// Booking, the rest run on their researched defaults). What is still missing before the clinic goes live, each with a link; the card
// hides when nothing is missing. Read-only, Owner only (data.ts gates the role), no new setting: it reuses the Admin Pusat setup model
// (PR-33g assessBranch over readBranchFacts) and adds the clinic-level facts the Owner confirms. Every fact is read under RLS as the
// owner, each under its own savepoint (guard.ts): a fact that cannot be read is left out, never reported as missing.
import type pg from "pg";
import { type BranchFacts, readBranchFacts } from "../admin-pusat/load";
import { assessBranch, type Raw } from "../admin-pusat/model";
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
  servicesWithoutStaff?: number | null; // active services whose version in force names nobody who may do them: they are sold but cannot start
  careTextPublished?: boolean | null; // the text a patient agrees to at registration (consent_texts, care_notice)
  shiftsPlanned?: boolean | null; // a staff shift was ever planned: without one no time is free to book
};

export function setupItems(f: SetupFacts): SetupItem[] {
  const items: SetupItem[] = [];
  if (f.taxProfileSet === false) items.push({ key: "pajak", group: MONEY, text: "Profil pajak (NPWP, status PKP) belum diisi", href: "/pengaturan/pajak" });
  if (f.paymentMethodsConfirmed === false) items.push({ key: "metode-bayar", group: MONEY, text: "Metode bayar belum dikonfirmasi", href: "/pengaturan/uang#SET-14-t" });
  const b = f.branch;
  if (b && b.activeServiceIds.length === 0) items.push({ key: "katalog", group: SERVICE, text: "Katalog layanan masih kosong", href: "/layanan" });
  if ((f.servicesWithoutStaff ?? 0) > 0) items.push({ key: "pelaksana", group: SERVICE, text: `${nf.format(f.servicesWithoutStaff!)} layanan belum punya staf yang boleh mengerjakannya`, href: "/layanan" });
  if (f.stockItems === 0) items.push({ key: "barang", group: SERVICE, text: "Barang stok belum didaftarkan (Apoteker atau Pembelian)" });
  if (f.careTextPublished === false) items.push({ key: "teks-persetujuan", group: START, text: "Teks persetujuan pasien belum diterbitkan", href: "/privasi" });
  if (f.shiftsPlanned === false) items.push({ key: "jadwal", group: START, text: "Jadwal kerja staf belum diisi", href: "/jadwal-staf" });
  if (!b) return items;
  const raw: Raw = { ...b, invitationsPending: 0, approvalsPending: [], roleRequestsPending: [] };
  for (const br of b.branches) {
    for (const i of assessBranch(raw, br).issues) items.push({ key: `${br.id}-${i.key}`, group: br.name, text: i.text, href: i.href });
    if ((f.stockItems ?? 0) > 0 && f.branchesWithStock && !f.branchesWithStock.includes(br.id)) {
      items.push({ key: `${br.id}-stok`, group: br.name, text: "Stok awal belum diisi (Apoteker atau Pembelian)" });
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
    servicesWithoutStaff: await one("performers", `select count(*)::int as v from catalog_versions v join catalog_items i on i.tenant_id = v.tenant_id and i.id = v.item_id
      where i.kind = 'service' and v.state = 'active' and not exists (select 1 from service_staff_eligibility e where e.tenant_id = v.tenant_id and e.version_id = v.id)`, (r) => r.v as number),
    careTextPublished: await one("care-text", `select exists (select 1 from consent_texts where purpose = 'care_notice') as v`, (r) => r.v as boolean),
    shiftsPlanned: await one("shifts", `select exists (select 1 from staff_shifts) as v`, (r) => r.v as boolean),
  };
  return setupItems(facts);
}
