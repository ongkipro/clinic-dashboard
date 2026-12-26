// 0636: the photo of a staff member or of a product. Append-only: the highest version is the photo of now, a version without a picture means taken away. The bytes stand
// in public_site_media. Written by photo_set and photo_remove, read by photo_files and photo_open.
import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, pgTable, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { catalogItems } from "../../catalog/schema";
import { publicSiteMedia } from "../../public-site/schema";
import { staff, tenants } from "../schema";

export const photoVersions = pgTable(
  "photo_versions",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    staffId: uuid("staff_id"),
    itemId: uuid("item_id"),
    version: integer("version").notNull(),
    mediaId: uuid("media_id"),
    setBy: uuid("set_by").notNull(),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    unique("photo_versions_tenant_id_id_key").on(t.tenantId, t.id),
    unique("photo_versions_staff_key").on(t.tenantId, t.staffId, t.version),
    unique("photo_versions_item_key").on(t.tenantId, t.itemId, t.version),
    foreignKey({ name: "photo_versions_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "photo_versions_staff_fk", columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "photo_versions_item_fk", columns: [t.tenantId, t.itemId], foreignColumns: [catalogItems.tenantId, catalogItems.id] }).onDelete("restrict"),
    foreignKey({ name: "photo_versions_media_fk", columns: [t.tenantId, t.mediaId], foreignColumns: [publicSiteMedia.tenantId, publicSiteMedia.id] }).onDelete("restrict"),
    foreignKey({ name: "photo_versions_set_by_fk", columns: [t.tenantId, t.setBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    index("photo_versions_media_idx").on(t.tenantId, t.mediaId).where(sql`${t.mediaId} is not null`),
    check("photo_versions_subject_check", sql`(${t.staffId} is null) <> (${t.itemId} is null)`),
    check("photo_versions_version_check", sql`${t.version} >= 1`),
  ],
).enableRLS();
