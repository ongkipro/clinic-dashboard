// Server data for Pengaturan (19 §2.17, PR-38). Server only.
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import "server-only";
import type pg from "pg";
import type { Role } from "../../../auth/policy";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { commercialCatalog } from "../../../modules/catalog/catalog";
import { listRules } from "../../../modules/commission/commission";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { CONSENT_PURPOSES, currentText } from "../../../modules/patients/consents/consents";
import { getSiteAdminView } from "../../../modules/public-site";
import { GROUPS, type GroupSlug, groupOf, SETTINGS } from "../../../modules/settings/registry";
import { accessFor, groupRows, type Row } from "../../../modules/settings/settings";
import { getTaxProfile, type TaxProfile } from "../../../modules/tax/tax";
import type { ExemptItem } from "./tax-review";

// The groups the acting role has at least one row in (a group page without rows is absent).
export function groupsFor(role: Role) {
  return GROUPS.filter((g) => SETTINGS.some((s) => s.group === g.slug && accessFor(s, role)));
}

// /pengaturan: whether the acting role has a setting at all; which one opens first is the column's order (frame.tsx).
export async function loadIndex(): Promise<{ kind: "redirect"; to: string } | { kind: "forbidden"; role?: Role } | { kind: "ok"; role: Role }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role = rc.active.context.actingRole;
  return groupsFor(role).length ? { kind: "ok", role } : { kind: "forbidden", role };
}

export type GroupPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: Role } // the acting role, when there is one
  | { kind: "not-found" }
  | {
      kind: "ok";
      group: { slug: GroupSlug; label: string };
      role: Role;
      rows: Row[];
      branch: { id: string; name: string } | null; // branch-scoped rows show this branch
      tenantWide: boolean;
      branches: { id: string; name: string }[];
      ctx: RenderedContext;
      live: Record<string, string>; // ref rows: the state on the owning page, when its reader admits this role
      clinic: string; // the PT name (SET-1's display-name fallback)
      exempt: ExemptItem[]; // LEDGER-21: what the owner reviews before PKP; empty for everyone else
      tax: TaxProfile | null; // SET-39 for the owner (the only role tax_profile_set admits): the Profil Pajak form
    };

// R4 pattern: a ref row showed only its static default ("Belum ada sampai owner mengisi") as if it were the state.
// Where the owning module has a reader this role may call, show the live state instead; each read runs under a
// savepoint so a refusal (the reader's own role gate) only drops that line.
async function part<T = string>(db: pg.ClientBase, fn: () => Promise<T | null>): Promise<T | null> {
  await db.query("savepoint pengaturan_live");
  try {
    const r = await fn();
    await db.query("release savepoint pengaturan_live");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint pengaturan_live");
    // A reader's refusal (mapped CommandError, or a raw "ERR_…" from a definer the module does not map) drops the line.
    if (e instanceof CommandError || /^ERR_[A-Z_]+:/.test((e as { message?: string }).message ?? "")) return null;
    throw e;
  }
}

const day = (d: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));

async function liveState(db: pg.ClientBase, keys: Set<string>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (keys.has("SET-24")) {
    const s = await part(db, async () => {
      const n = (await listRules(db)).rules.filter((r) => r.versions.some((v) => v.in_force)).length;
      return n === 0 ? "Belum ada aturan komisi yang berlaku" : `${n} aturan komisi berlaku`;
    });
    if (s) out["SET-24"] = s;
  }
  if (keys.has("SET-39")) {
    const s = await part(db, async () => {
      const t = await getTaxProfile(db);
      return t.is_pkp ? `PKP${t.pkp_effective_from ? ` sejak ${day(t.pkp_effective_from)}` : ""}${t.npwp ? ` · NPWP ${t.npwp}` : ""}${t.tax_address ? ` · ${t.tax_address}` : " · alamat terdaftar belum diisi"}` : `Bukan PKP${t.npwp ? ` · NPWP ${t.npwp}` : " · NPWP belum diisi"}`;
    });
    if (s) out["SET-39"] = s;
  }
  if (keys.has("SET-36")) {
    const s = await part(db, async () => {
      const v = await getSiteAdminView(db);
      const site = v.site;
      const state = !site ? "Situs belum dibuat" : site.state === "published" ? "Situs terbit" : site.state === "unpublished" ? "Situs diturunkan" : "Situs belum terbit";
      const sections = site ? [site.showTreatments && "Perawatan", site.showBranches && "Cabang", site.showDoctors && "Dokter"].filter(Boolean).join(", ") : "";
      return `${state}${sections ? ` · bagian aktif: ${sections}` : ""}${site?.tariffListAllowed ? " · harga boleh tampil" : " · harga tidak tampil"}`;
    });
    if (s) out["SET-36"] = s;
  }
  if (keys.has("SET-33")) {
    // The numbers in force are fixed per module (DEC-050 MRN, DEC-083 invoice/receipt, DEC-077 PO); no reader needed.
    const ym = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7).replace("-", "");
    out["SET-33"] = `Rekam medis RM-000123 · tagihan INV-[kode cabang]-${ym}-0001 · pembelian PO-${ym}-0001`;
  }
  if (keys.has("SET-45")) {
    // The purposes /privasi publishes texts for (privasi/actions.ts PURPOSES); the procedure text comes from Master Layanan.
    const purposes = CONSENT_PURPOSES.filter((p) => p !== "procedure");
    const s = await part(db, async () => {
      const rows = await Promise.all(purposes.map((p) => currentText(db, p)));
      const set = rows.filter((r) => r !== null);
      return set.length === 0 ? "Belum ada teks persetujuan yang berlaku" : `${set.length} dari ${purposes.length} tujuan punya teks berlaku`;
    });
    if (s) out["SET-45"] = s;
  }
  return out;
}

// `cabang` selects the branch of branch-scoped rows for tenant-wide roles (empty = the
// tenant value); branch roles always see their active branch.
export async function loadGroup(slug: string, cabang: string | undefined): Promise<GroupPage> {
  const g = groupOf(slug);
  if (!g) return { kind: "not-found" };
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const { actingRole: role, activeBranchId } = rc.active.context;
  if (!groupsFor(role).some((x) => x.slug === g.slug)) return { kind: "forbidden", role };
  const branches = rc.active.branches;
  const branch = rc.active.tenantWide
    ? (branches.find((b) => b.id === cabang) ?? null)
    : (branches.find((b) => b.id === activeBranchId) ?? null);
  const { rows, live, tax, exempt } = await withTenantContext(await appPool(), rc.active.context, async (db) => {
    const rows = await groupRows(db, role, g.slug, branch?.id ?? null);
    const live = await liveState(db, new Set(rows.filter((r) => r.def.kind === "ref").map((r) => r.def.key)));
    // DEC-138 (3): the owner edits SET-39 here over setTaxProfile (tax_profile_set admits only the owner).
    const tax = role === "owner" && rows.some((r) => r.def.key === "SET-39") ? await part<TaxProfile>(db, () => getTaxProfile(db)) : null;
    const exempt: ExemptItem[] = tax ? (await commercialCatalog(db)).filter((r) => r.taxCategory === "exempt_medical" && (r.kind === "service" || r.kind === "package"))
      .map((r) => ({ id: r.itemId, name: r.name, basis: r.taxBasis, service: r.kind === "service" })) : [];
    return { rows, live, tax, exempt };
  });
  return { kind: "ok", group: g, role, rows, branch, tenantWide: rc.active.tenantWide, branches, ctx: renderedContext(rc.active.context), live, clinic: rc.active.clinic.name, tax, exempt };
}
