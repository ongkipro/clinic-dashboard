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
/** MF-8: a product of a bundle beside the treatments, as one list for the marks and the words; "+" keeps a product apart from a treatment. */
export type BundleProduct = { item_id: string; name: string | null; quantity: number };
export const heldBy = (c: { rows: { service_item_id: string; service: string | null; count: number }[]; products: BundleProduct[] }) =>
  [...c.rows.map(({ service_item_id, service, count }) => ({ service_item_id, service, count })), ...c.products.map((p) => ({ service_item_id: `+${p.item_id}`, service: p.name, count: p.quantity }))];
export const heldText = (x: { service_item_id: string; service: string | null; count: number }) => `${x.service ?? "Item"} ${x.count}${x.service_item_id.startsWith("+") ? "" : " sesi"}`;
/** The products in each of these packages as sold today, by package item: only bundles are in the answer. */
export async function bundleProducts(db: pg.ClientBase, packageItemIds: string[]): Promise<Record<string, { name: string; quantity: number }[]>> {
  if (!packageItemIds.length) return {};
  const out: Record<string, { name: string; quantity: number }[]> = {};
  for (const r of (await db.query(`select p.item_id::text id, coalesce(g.name, 'Produk') as name, c.quantity from catalog_commercial() p join package_products c on c.package_version_id = p.version_id
      left join catalog_commercial() g on g.item_id = c.item_id where p.item_id = any($1::uuid[]) order by p.item_id, c.seq`, [packageItemIds])).rows) (out[r.id] ??= []).push({ name: r.name, quantity: Number(r.quantity) });
  return out;
}
export type PackageRow = { service: string | null; count: number; product?: boolean };
export async function packageVersionRows(db: pg.ClientBase, versionId: string): Promise<PackageRow[]> {
  // Names from the commercial projection: every member reads it, catalog_versions itself is for the clinical roles.
  return (await db.query(`select s.name as service, c.count, c.product from (select service_item_id as item, count, seq, false as product from package_contents where package_version_id = $1
                             union all select item_id, quantity, seq, true from package_products where package_version_id = $1) c left join catalog_commercial() s on s.item_id = c.item
                           order by c.product, c.seq`, [versionId])).rows.map(({ product, ...r }) => (product ? { ...r, product } : r));
}
/** The services of these packages as they are on sale today, by package item: what a chosen package will pay is not billed apart. */
export async function packageServices(db: pg.ClientBase, packageItemIds: string[]): Promise<Record<string, string[]>> {
  if (!packageItemIds.length) return {};
  return Object.fromEntries((await db.query(`select p.item_id::text as id, array_agg(c.service_item_id::text order by c.seq) as services from catalog_commercial() p
      join package_contents c on c.package_version_id = p.version_id where p.item_id = any($1::uuid[]) group by 1`, [packageItemIds])).rows.map((r) => [r.id as string, r.services as string[]]));
}
