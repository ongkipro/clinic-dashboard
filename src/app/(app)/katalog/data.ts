// Katalog & Harga data (UX-25, PR-41, T-033): one request in the active context. Every member reads
// the commercial projection; the clinical-content roles (DEC-046 (2)) also read versions with their
// clinical fields; editors and facility heads see unpublished ones (RLS decides). Owner, Admin
// Pusat and Manager publish.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { catalogItem, commercialCatalog, type CommercialRow, itemVersions, openReview, unpublishedItems, type UnpublishedRow, type VersionRow } from "../../../modules/catalog/catalog";
import { priceBranches, priceRows, summarise } from "../../../modules/catalog/prices/prices";
import { emptyPackageVersions, type PackageRow, packageVersionRows } from "../../../modules/packages/contents";
import { type StoppedItem, stoppedItems } from "../../../modules/packages/on-sale";
import { packageDefaults, type PackageDefaults } from "../../../modules/packages/terms";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import type { BranchPrices } from "./harga-cabang/summary";
import { READERS as STOCK_READERS } from "../stok/labels";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { itemPhotos, type PhotoFiles } from "../../../modules/org/photos/photos";
import { clinicIsPkp } from "../../../modules/tax/start";

export const EDITORS = ["owner", "admin_pusat", "manager"] as const;
// Isi Paket (package_contents_set): the manager makes a package, but only these two roles fill it.
export const CONTENT_EDITORS: readonly string[] = ["owner", "admin_pusat"];
export const CLINICAL_READERS = ["owner", "admin_pusat", "manager", "facility_head", "doctor", "nurse", "therapist", "pharmacist"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Base = { canEdit: boolean; seesClinical: boolean; role: string; staffId: string; ctx: RenderedContext };
export type ListData = { kind: "redirect"; to: string } | { kind: "forbidden" } | ({ kind: "ok"; rows: CommercialRow[]; unpublished: UnpublishedRow[]; empty: Set<string>; stopped: Set<string>; defaults: PackageDefaults; pkp: boolean; photos: PhotoFiles } & Base);
export type DetailData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "not-found" }
  | ({ kind: "ok"; item: { id: string; kind: string; code: string }; commercial: CommercialRow | null; versions: VersionRow[]; stocked?: string | null; stopped: StoppedItem | null; photo: string | null; openReview: string | null; prices: BranchPrices | null; contents: { versionId: string; rows: PackageRow[] } | null; defaults: PackageDefaults; pkp: boolean } & Base);

async function context() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" as const };
  const c = rc.active.context;
  const base: Base = {
    canEdit: (EDITORS as readonly string[]).includes(c.actingRole),
    seesClinical: (CLINICAL_READERS as readonly string[]).includes(c.actingRole),
    role: c.actingRole,
    staffId: c.staffId,
    ctx: renderedContext(c),
  };
  return { kind: "ok" as const, c, base };
}

export async function loadCatalog(): Promise<ListData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  const UNPUBLISHED_READERS = ["owner", "admin_pusat", "manager", "facility_head"];
  const { rows, unpublished, empty, stopped, defaults, pkp, photos } = await withTenantContext(await appPool(), x.c, async (db) => {
    const rows = await commercialCatalog(db);
    // Items without an active version (first version waiting, rejected or withdrawn): editors and
    // facility heads only (review round 1, P2); not sellable.
    const unpublished = UNPUBLISHED_READERS.includes(x.c.actingRole) ? await unpublishedItems(db) : [];
    const goods = [...rows, ...unpublished].filter((r) => r.kind === "product" || r.kind === "material").map((r) => r.itemId);
    const stopped = new Set((await stoppedItems(db)).keys());
    return { rows, unpublished, stopped, photos: await itemPhotos(db, goods), pkp: await clinicIsPkp(db), defaults: await packageDefaults(db), empty: await emptyPackageVersions(db, [...rows, ...unpublished].filter((r) => r.kind === "package").map((r) => r.versionId)) };
  });
  return { kind: "ok", rows, unpublished, empty, stopped, defaults, pkp, photos, ...x.base };
}

export async function loadItem(id: string): Promise<DetailData> {
  if (!UUID.test(id)) return { kind: "not-found" };
  const x = await context();
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => {
    const item = await catalogItem(db, id);
    if (!item) return { kind: "not-found" as const };
    const commercial = (await commercialCatalog(db)).find((r) => r.itemId === id) ?? null;
    const versions = x.base.seesClinical ? await itemVersions(db, id) : [];
    // T-034: the open review of a pending version (clinical or materials), for Tarik Ajuan.
    const pending = versions.find((v) => v.state === "pending_review");
    // T-035: branch prices for a sellable item with an active version (plan r1 P2-2).
    const branches = commercial && item.kind !== "material" ? await priceBranches(db) : [];
    const prices = commercial && item.kind !== "material"
      ? { branches, summary: summarise(await priceRows(db, id), branches.map((b) => b.id), commercial.normalPrice) }
      : null;
    // A package: what the version sold now holds, or the one that waits for its review.
    const held = item.kind === "package" ? commercial?.versionId ?? pending?.id : undefined;
    const contents = held ? { versionId: held, rows: await packageVersionRows(db, held) } : null;
    // where its stock is kept, for who opens Stok; null when it has no stock item yet
    const stocked = (item.kind === "product" || item.kind === "material") && STOCK_READERS.has(x.base.role)
      ? (await db.query<{ id: string }>(`select id from stock_items where catalog_item_id = $1 limit 1`, [id])).rows[0]?.id ?? null : undefined;
    const stopped = (await stoppedItems(db)).get(id) ?? null;
    const photo = (await itemPhotos(db, [id]))[id] ?? null;
    return { kind: "ok" as const, item, commercial, versions, stocked, stopped, photo, openReview: pending ? await openReview(db, pending) : null, prices, contents, defaults: await packageDefaults(db), pkp: await clinicIsPkp(db), ...x.base };
  });
}
