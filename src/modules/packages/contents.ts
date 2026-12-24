// What a package holds, for the catalogue pages (N12): which package versions have no services yet, so nobody finds out at the cashier.
// Catalogue configuration, read under RLS (package_contents_readable: every member of the clinic). Isi Paket itself reads and writes through
// packageContents and setPackageContents.
import type pg from "pg";

/** Of these package versions, the ones without a single service. A sale of one is refused (package_empty). */
export async function emptyPackageVersions(db: pg.ClientBase, versionIds: string[]): Promise<Set<string>> {
  if (!versionIds.length) return new Set();
  return new Set((await db.query(
    `select x::text as id from unnest($1::uuid[]) x where not exists (select 1 from package_contents c where c.package_version_id = x)`, [versionIds])).rows.map((r) => r.id as string));
}
/** What a package holds as one short text, whatever the order of its lines: two saves are compared by it (setPackageContents). */
export const contentsMark = (rows: { service_item_id: string; count: number }[]) => rows.map((r) => `${r.service_item_id}:${r.count}`).sort().join(",");
/** The mark of a package on sale and of its change that waits for a review, which a save replaces too: named apart only while they differ. */
export const savedMark = (rows: Parameters<typeof contentsMark>[0], waiting?: Parameters<typeof contentsMark>[0]) =>
  waiting && contentsMark(waiting) !== contentsMark(rows) ? `${contentsMark(rows)}|${contentsMark(waiting)}` : contentsMark(rows);
export type PackageRow = { service: string | null; count: number };
export async function packageVersionRows(db: pg.ClientBase, versionId: string): Promise<PackageRow[]> {
  // Names from the commercial projection: every member reads it, catalog_versions itself is for the clinical roles.
  return (await db.query(`select s.name as service, c.count from package_contents c left join catalog_commercial() s on s.item_id = c.service_item_id
                           where c.package_version_id = $1 order by c.seq`, [versionId])).rows;
}
/** The services of these packages as they are on sale today, by package item: what a chosen package will pay is not billed apart. */
export async function packageServices(db: pg.ClientBase, packageItemIds: string[]): Promise<Record<string, string[]>> {
  if (!packageItemIds.length) return {};
  return Object.fromEntries((await db.query(`select p.item_id::text as id, array_agg(c.service_item_id::text order by c.seq) as services from catalog_commercial() p
      join package_contents c on c.package_version_id = p.version_id where p.item_id = any($1::uuid[]) group by 1`, [packageItemIds])).rows.map((r) => [r.id as string, r.services as string[]]));
}
