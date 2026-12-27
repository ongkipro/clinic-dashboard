// 0647: what the Owner approved for the sign-in pages of the clinic. Append-only: the highest version is in force. Written by sign_in_look_save; read by sign_in_look_view
// (Owner) and, before the sign-in, by sign_in_look_by_key. The bytes of logo and icons stand in public_site_media.
import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { publicSiteMedia } from "../../public-site/schema";
import { staff, tenants } from "../schema";

export const signInLooks = pgTable(
  "sign_in_looks",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    version: integer("version").notNull(),
    enabled: boolean("enabled").notNull(),
    name: text("name").notNull(),
    accent: text("accent"),
    logoMediaId: uuid("logo_media_id"),
    iconMediaId: uuid("icon_media_id"),
    icon192MediaId: uuid("icon_192_media_id"),
    icon48MediaId: uuid("icon_48_media_id"),
    linkKey: text("link_key").notNull(),
    setBy: uuid("set_by").notNull(),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    unique("sign_in_looks_tenant_id_id_key").on(t.tenantId, t.id),
    unique("sign_in_looks_version_key").on(t.tenantId, t.version),
    foreignKey({ name: "sign_in_looks_tenant_fk", columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "sign_in_looks_logo_fk", columns: [t.tenantId, t.logoMediaId], foreignColumns: [publicSiteMedia.tenantId, publicSiteMedia.id] }).onDelete("restrict"),
    foreignKey({ name: "sign_in_looks_icon_fk", columns: [t.tenantId, t.iconMediaId], foreignColumns: [publicSiteMedia.tenantId, publicSiteMedia.id] }).onDelete("restrict"),
    foreignKey({ name: "sign_in_looks_icon_192_fk", columns: [t.tenantId, t.icon192MediaId], foreignColumns: [publicSiteMedia.tenantId, publicSiteMedia.id] }).onDelete("restrict"),
    foreignKey({ name: "sign_in_looks_icon_48_fk", columns: [t.tenantId, t.icon48MediaId], foreignColumns: [publicSiteMedia.tenantId, publicSiteMedia.id] }).onDelete("restrict"),
    foreignKey({ name: "sign_in_looks_set_by_fk", columns: [t.tenantId, t.setBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    index("sign_in_looks_link_key_idx").on(t.linkKey),
    check("sign_in_looks_version_check", sql`${t.version} >= 1`),
    check("sign_in_looks_accent_check", sql`${t.accent} is null or ${t.accent} ~ '^#[0-9A-Fa-f]{6}$'`),
    check("sign_in_looks_link_key_check", sql`${t.linkKey} ~ '^[0-9a-f]{32}$'`),
    check("sign_in_looks_icons_check", sql`(${t.iconMediaId} is null) = (${t.icon192MediaId} is null) and (${t.iconMediaId} is null) = (${t.icon48MediaId} is null)`),
  ],
).enableRLS();
