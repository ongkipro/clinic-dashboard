// Master Layanan data (UX-25, PR-88, T-034): one request in the active context. The 19 row's roles
// open it: Admin Pusat, Owner, Facility head, Pharmacist; Manager edits the catalog too (DEC-046), so
// it opens it as well. The list is the commercial projection's services (category, durations,
// online-bookable). The detail reads the versions and their rows as RLS allows: clinical-content roles
// see active and superseded versions; editors and facility heads also unpublished ones; a pharmacist
// never unpublished clinical text (DEC-047 (2)) and sees pending recipes only in Persetujuan.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { catalogItem, commercialCatalog, type CommercialRow, itemVersions, openReview, type RecipeItem, recipeItems, serviceRows, type ServiceRows, unpublishedItems, type UnpublishedRow, type VersionRow } from "../../../modules/catalog/catalog";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { priceBranches, priceRows, summarise } from "../../../modules/catalog/prices/prices";
import { listStaff } from "../../../modules/org/staff/staff";
import { type AdminServiceWebRow, getSiteAdminView } from "../../../modules/public-site/db";
import { settingValue } from "../../../modules/settings/settings";
import { clinicIsPkp } from "../../../modules/tax/start";
import type { BranchPrices } from "../katalog/harga-cabang/summary";

export const READERS = ["owner", "admin_pusat", "manager", "facility_head", "pharmacist"] as const;
export const EDITORS = ["owner", "admin_pusat", "manager"] as const;
const UNPUBLISHED_READERS = ["owner", "admin_pusat", "manager", "facility_head"];
// The Master Layanan readers that /situs admits (situs/page.tsx ALLOWED_ROLES; site_admin_view's actor list).
export const SITE_EDITORS = ["owner", "admin_pusat", "facility_head"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Base = { canEdit: boolean; role: string; staffId: string; ctx: RenderedContext };
export type ListData = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | ({ kind: "ok"; rows: CommercialRow[]; unpublished: UnpublishedRow[] } & Base);
export type Version = VersionRow & { rows: ServiceRows };
export type DetailData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "not-found" }
  | ({ kind: "ok"; item: { id: string; kind: string; code: string }; commercial: CommercialRow | null; versions: Version[]; openReview: string | null; staffNames: Record<string, string>; prices: BranchPrices | null;
      offeredAt: string[]; // the branches whose list of services holds this one (branch_services); booking refuses it elsewhere
      // Situs tab (audit E2-07): undefined = this role does not read the site; null = no web field yet.
      web: AdminServiceWebRow["webField"] | undefined } & Base);
export type StaffOption = { id: string; name: string; roles: string[] };

async function context() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" as const, role: undefined };
  const c = rc.active.context;
  if (!(READERS as readonly string[]).includes(c.actingRole)) return { kind: "forbidden" as const, role: c.actingRole as string };
  const base: Base = { canEdit: (EDITORS as readonly string[]).includes(c.actingRole), role: c.actingRole, staffId: c.staffId, ctx: renderedContext(c) };
  return { kind: "ok" as const, c, base };
}

export async function loadServices(): Promise<ListData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  const { rows, unpublished } = await withTenantContext(await appPool(), x.c, async (db) => ({
    rows: (await commercialCatalog(db)).filter((r) => r.kind === "service"),
    unpublished: UNPUBLISHED_READERS.includes(x.c.actingRole) ? (await unpublishedItems(db)).filter((r) => r.kind === "service") : [],
  }));
  return { kind: "ok", rows, unpublished, ...x.base };
}

// Active clinical staff for the eligibility picker (editors read staff; T-029).
const CLINICAL = ["doctor", "nurse", "therapist"];
async function clinicalStaff(db: Parameters<typeof listStaff>[0]): Promise<StaffOption[]> {
  return (await listStaff(db))
    .filter((s) => s.active && s.roles.some((r) => CLINICAL.includes(r.role)))
    .map((s) => ({ id: s.staffId, name: s.name, roles: s.roles.map((r) => r.role).filter((r) => CLINICAL.includes(r)) }));
}

// Situs tab (audit E2-07). lazy: the whole site admin view is read for one service; add a per-item reader in
// public-site/db.ts if it grows. A refusal (42501: e.g. a suspended tenant's site capability) hides the tab's data
// instead of failing the page; it runs under a savepoint so the page's transaction survives.
async function webField(db: Parameters<typeof getSiteAdminView>[0], id: string): Promise<AdminServiceWebRow["webField"] | undefined> {
  await db.query("savepoint site_view");
  try {
    const f = (await getSiteAdminView(db)).services.find((s) => s.itemId === id)?.webField ?? null;
    await db.query("release savepoint site_view");
    return f;
  } catch (e) {
    await db.query("rollback to savepoint site_view");
    if ((e as { code?: string }).code === "42501") return undefined;
    throw e;
  }
}

export async function loadService(id: string, opts: { staff?: boolean } = {}): Promise<DetailData & { stock?: RecipeItem[]; staff?: StaffOption[]; keptStaffIds?: string[]; pkp?: boolean }> {
  if (!UUID.test(id)) return { kind: "not-found" };
  const x = await context();
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => {
    const item = await catalogItem(db, id);
    if (!item || item.kind !== "service") return { kind: "not-found" as const };
    const commercial = (await commercialCatalog(db)).find((r) => r.itemId === id) ?? null;
    const versions: Version[] = [];
    for (const v of await itemVersions(db, id)) versions.push({ ...v, rows: await serviceRows(db, v.id) });
    const pending = versions.find((v) => v.state === "pending_review");
    // Staff names for eligibility rows (only roles that read staff get names; others see "Staf").
    const named = new Set(versions.flatMap((v) => v.rows.eligibility.map((e) => e.staffId).filter((s): s is string => !!s)));
    const staffNames: Record<string, string> = {};
    if (named.size && UNPUBLISHED_READERS.includes(x.c.actingRole)) {
      for (const r of (await db.query(`select id, display_name from staff where id = any($1::uuid[])`, [[...named]])).rows) staffNames[r.id] = r.display_name;
    }
    return {
      kind: "ok" as const, item, commercial, versions, staffNames, ...(opts.staff ? { pkp: await clinicIsPkp(db) } : {}),
      openReview: pending ? await openReview(db, pending) : null,
      // T-035: branch prices once the service has an active version (plan r1 P2-2).
      prices: commercial ? await (async () => {
        const branches = await priceBranches(db);
        return { branches, summary: summarise(await priceRows(db, id), branches.map((b) => b.id), commercial.normalPrice) };
      })() : null,
      offeredAt: (await db.query<{ name: string }>(`select b.name from branch_services s join branches b on b.id = s.branch_id where s.item_id = $1 order by b.name`, [id])).rows.map((r) => r.name),
      staff: opts.staff && x.base.canEdit ? await clinicalStaff(db) : undefined,
      stock: opts.staff && x.base.canEdit ? await recipeItems(db) : undefined,
      // Review W4-fixA L2: for a manager, the hidden (other-branch) named rows of the carry-forward version that a save keeps
      // (catalog_eligibility_kept, the rule catalog_publish applies); the rest are dropped and the save goes to review.
      keptStaffIds: opts.staff && x.c.actingRole === "manager" && versions.length
        ? (await db.query<{ k: string[] }>(`select catalog_eligibility_kept($1) as k`,
            [(versions.find((v) => v.state === "active") ?? versions.reduce((m, v) => (v.version > m.version ? v : m))).id])).rows[0].k
        : undefined,
      web: commercial && SITE_EDITORS.includes(x.c.actingRole) ? await webField(db, id) : undefined,
      ...x.base,
    };
  });
}

export type Durations = { persiapan: number; tindakan: number; jeda: number };
export async function loadNew(): Promise<{ kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | ({ kind: "ok"; staff: StaffOption[]; stock: RecipeItem[]; durations: Durations; controls: number; pkp: boolean } & Base)> {
  const x = await context();
  if (x.kind !== "ok") return x;
  if (!x.base.canEdit) return { kind: "forbidden", role: x.base.role };
  // SET-4 (audit E2-15): the tenant's default durations pre-fill a new service.
  // LEDGER-21 (P01): a clinic registered for VAT, also from a later date, chooses the tax category itself.
  const { staff, stock, durations, controls, pkp } = await withTenantContext(await appPool(), x.c, async (db) => ({
    staff: await clinicalStaff(db), stock: await recipeItems(db), durations: await settingValue<Durations>(db, "SET-4"),
    controls: (await settingValue<{ jumlah: number }>(db, "SET-7")).jumlah, // rulebook 25: a new service starts with the clinic's number
    pkp: await clinicIsPkp(db),
  }));
  return { kind: "ok", staff, stock, durations, controls, pkp, ...x.base };
}
