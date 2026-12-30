// Catalog & branch price import from a spreadsheet (GAP-07, HYG-AUDIT-63; PR-41, PR-42, PR-85 model of T-128).
// - Dry run: the file is read (sheet.ts), each row checked, then planned against the tenant's catalog: new item, new version
//   (name, tax or normal price changed), or unchanged; a branch price is set only where it differs from the price in force.
// - Apply: one keyed command (runCommand "catalog_import"): the plan is made again inside the transaction, then every change
//   goes through the screens' own writers: catalog_publish (a new version; earlier versions and the sales that used them stay
//   untouched, DEC-046) and branch_price_set (effective now; Owner only, IAM-11). Nothing is ever deleted or withdrawn.
//   All rows or none: the first refused row rolls the whole import back and names its row.
// - An update carries every field the file does not name from the active version (commercial, clinical, recipe, service
//   master), so an import never sends a clinical or recipe change to review and never clears a field.
import type pg from "pg";
import { runCommand, type Json } from "../../lib/command";
import { commercialCatalog, publish, unpublishedItems, versionsOf, type CatalogFields, type VersionRow } from "../catalog/catalog";
import { priceRows, setBranchPrice, summarise } from "../catalog/prices/prices";
import { clinicIsPkp, NOT_REVIEWED } from "../tax/start";
import { ImportRowError, rowError } from "./row-error";
import { CATALOG_COLUMNS, CATALOG_REQUIRED, parseRupiah, parseSheet, type SheetIssue } from "./sheet";

export type CatalogImportKind = "service" | "product" | "material";
export type TaxCategory = CatalogFields["tax_category"];
export type CatalogImportItem = {
  rowNo: number; kind: CatalogImportKind; code: string; name: string; taxCategory: TaxCategory | null; taxBasis: string | null;
  normalPrice: number; prices: { rowNo: number; branchCode: string; price: number }[];
};

const KIND: Record<string, CatalogImportKind> = {
  layanan: "service", service: "service", produk: "product", product: "product", bahan: "material", bhp: "material", "bahan_(bhp)": "material", material: "material",
};
const TAX: Record<string, TaxCategory> = {
  exempt_medical: "exempt_medical", "jasa medis": "exempt_medical", "jasa medis (bebas ppn)": "exempt_medical",
  taxable_service: "taxable_service", "jasa kena pajak": "taxable_service",
  taxable_goods: "taxable_goods", "barang kena pajak": "taxable_goods",
  non_object: "non_object", "bukan objek pajak": "non_object",
};
const CODE = /^[A-Za-z0-9][A-Za-z0-9-]{1,31}$/;

// The file's rows as items (one item per code; repeated rows of a code add branch prices and must repeat the item fields).
export function readCatalogSheet(text: string): { ok: true; items: CatalogImportItem[] } | { ok: false; issues: SheetIssue[] } {
  const sheet = parseSheet(text, CATALOG_REQUIRED, CATALOG_COLUMNS);
  if (!sheet.ok) return sheet;
  const issues: SheetIssue[] = [];
  const byCode = new Map<string, CatalogImportItem>();
  for (const { rowNo, cells } of sheet.rows) {
    const bad = (code: string) => issues.push({ rowNo, code });
    const kind = KIND[(cells.jenis ?? "").toLowerCase().replace(/\s+/g, "_")];
    if (!kind) bad("invalid_kind");
    const code = cells.kode ?? "";
    if (!CODE.test(code)) bad("invalid_code");
    const name = (cells.nama ?? "").replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 120) bad("invalid_name");
    const taxRaw = (cells.kategori_pajak ?? "").toLowerCase().replace(/\s+/g, " ");
    const taxCategory = taxRaw === "" ? null : TAX[taxRaw] ?? null;
    if (taxRaw !== "" && !taxCategory) bad("invalid_tax_category");
    const taxBasis = (cells.dasar_pajak ?? "") || null;
    if (taxBasis !== null && (taxBasis.length < 3 || taxBasis.length > 300)) bad("invalid_tax_basis");
    const normalPrice = parseRupiah(cells.harga_normal ?? "");
    if (normalPrice === null) bad("invalid_amount");
    const branchCode = (cells.kode_cabang ?? "").toUpperCase();
    const priceRaw = cells.harga_cabang ?? "";
    const branchPrice = priceRaw === "" ? null : parseRupiah(priceRaw);
    if ((branchCode === "") !== (priceRaw === "") || (priceRaw !== "" && (branchPrice === null || branchPrice < 1))) bad("invalid_branch_price");
    if (!kind || !CODE.test(code) || name.length < 2 || name.length > 120 || normalPrice === null) continue;
    const key = code.toUpperCase();
    const item: CatalogImportItem = { rowNo, kind, code: key, name, taxCategory, taxBasis, normalPrice, prices: [] };
    const prior = byCode.get(key);
    if (prior && (prior.kind !== kind || prior.name !== name || prior.taxCategory !== taxCategory || prior.taxBasis !== taxBasis || prior.normalPrice !== normalPrice)) {
      bad("conflicting_item_rows");
      continue;
    }
    const target = prior ?? item;
    if (!prior) byCode.set(key, item);
    if (branchCode && branchPrice !== null && branchPrice >= 1) {
      if (target.prices.some((p) => p.branchCode === branchCode)) bad("duplicate_branch_price");
      else target.prices.push({ rowNo, branchCode, price: branchPrice });
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, items: [...byCode.values()] };
}

export type CatalogPlanRow = {
  rowNo: number; code: string; kind: CatalogImportKind; name: string; action: "create" | "update" | "unchanged";
  itemId: string | null; currentName: string | null; normalPrice: number; currentPrice: number | null;
  // scheduledFrom (review m8): a later price already scheduled at that branch stays and replaces this one from that time.
  prices: { rowNo: number; branchCode: string; branchId: string; price: number; currentPrice: number; action: "set" | "unchanged"; scheduledFrom: string | null }[];
};
export type CatalogPlan = { rows: CatalogPlanRow[]; counts: { create: number; update: number; unchanged: number; prices: number } };

// The plan against the caller's own catalog, branches and prices (RLS: another tenant's codes are unknown here, so an import
// names only the caller's tenant). canSetPrices: the acting role may override branch prices (Owner, IAM-11).
export async function planCatalogImport(db: pg.ClientBase, items: CatalogImportItem[], canSetPrices: boolean):
  Promise<{ ok: true; plan: CatalogPlan } | { ok: false; issues: SheetIssue[] }> {
  const issues: SheetIssue[] = [];
  const branches = new Map((await db.query<{ id: string; code: string }>(`select id, code from branches`)).rows.map((b) => [b.code.toUpperCase(), b.id]));
  const active = new Map((await commercialCatalog(db)).map((r) => [r.code.toUpperCase(), r]));
  const unpublished = new Map((await unpublishedItems(db)).map((r) => [r.code.toUpperCase(), r]));
  const anyPrices = items.some((i) => i.prices.length > 0);
  const overrides = anyPrices ? await priceRows(db) : [];
  // LEDGER-21: a new service without a tax category starts as Tambah Layanan does (taxable, not reviewed); a PKP clinic must fill it in.
  const startsTaxable = !(await clinicIsPkp(db));
  const rows: CatalogPlanRow[] = [];
  for (const i of items) {
    const cur = active.get(i.code);
    const bad = (code: string, rowNo = i.rowNo) => issues.push({ rowNo, code });
    if (!cur && unpublished.has(i.code)) { bad("no_active_version"); continue; }
    if (cur && cur.kind !== i.kind) { bad("kind_mismatch"); continue; }
    if (cur?.pendingReview) { bad("review_pending"); continue; }
    if (!cur && (!i.taxCategory || !i.taxBasis) && !(i.kind === "service" && startsTaxable && !i.taxCategory && !i.taxBasis)) { bad("missing_tax"); continue; }
    const changed = cur && (cur.name !== i.name || cur.normalPrice !== i.normalPrice
      || (i.taxCategory !== null && cur.taxCategory !== i.taxCategory) || (i.taxBasis !== null && cur.taxBasis !== i.taxBasis));
    const prices: CatalogPlanRow["prices"] = [];
    for (const p of i.prices) {
      const branchId = branches.get(p.branchCode);
      if (!branchId) { bad("unknown_branch_code", p.rowNo); continue; }
      if (i.kind === "material") { bad("material_no_branch_price", p.rowNo); continue; }
      // The price in force once this import's normal price applies: the override in force, else the (new) normal price.
      const [s] = summarise(cur ? overrides.filter((o) => o.itemId === cur.itemId) : [], [branchId], i.normalPrice);
      const action = s.now === p.price ? "unchanged" : "set";
      if (action === "set" && !canSetPrices) { bad("price_owner_only", p.rowNo); continue; }
      prices.push({ rowNo: p.rowNo, branchCode: p.branchCode, branchId, price: p.price, currentPrice: s.now, action, scheduledFrom: s.next ? s.next.effectiveFrom.toISOString() : null });
    }
    rows.push({
      rowNo: i.rowNo, code: i.code, kind: i.kind, name: i.name, action: !cur ? "create" : changed ? "update" : "unchanged",
      itemId: cur?.itemId ?? null, currentName: cur?.name ?? null, normalPrice: i.normalPrice, currentPrice: cur?.normalPrice ?? null, prices,
    });
  }
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    plan: {
      rows,
      counts: {
        create: rows.filter((r) => r.action === "create").length,
        update: rows.filter((r) => r.action === "update").length,
        unchanged: rows.filter((r) => r.action === "unchanged").length,
        prices: rows.reduce((n, r) => n + r.prices.filter((p) => p.action === "set").length, 0),
      },
    },
  };
}

const ITEM_REASON = "Impor katalog dari spreadsheet";
const PRICE_REASON = "Impor harga cabang dari spreadsheet";

// The new version's fields: the file's name, tax and normal price over everything else of the active version.
function updateFields(all: VersionRow[], i: CatalogImportItem): { fields: CatalogFields; version: number } {
  const a = all.find((v) => v.state === "active");
  if (!a) throw new ImportRowError("ERR_VERSION_CONFLICT", i.rowNo);
  const fields: CatalogFields = {
    name: i.name, tax_category: i.taxCategory ?? (a.taxCategory as TaxCategory), tax_basis: i.taxBasis ?? a.taxBasis, normal_price: i.normalPrice,
    control_count: a.controlCount, control_validity_days: a.controlValidityDays, booking_dp_enabled: a.bookingDpEnabled, booking_dp_amount: a.bookingDpAmount,
    min_dp_pct: a.minDpPct, installments_allowed: a.installmentsAllowed, validity_days: a.validityDays, commission_scope: a.commissionScope,
    indications: a.indications, contraindications: a.contraindications, consent_template: a.consentTemplate, delegation: a.delegation,
  };
  return { fields, version: Math.max(...all.map((v) => v.version)) };
}

export type CatalogImportResult = { created: number; updated: number; unchanged: number; prices: number };

// The keyed apply (runs inside the caller's withTenantContext). No production go-live gate (review N4): catalog rows are
// configuration, like Katalog's own publish; the opening-stock import, real-world stock, keeps the gate. A replay of the key with the same file returns the stored
// counts and writes nothing; the same key with another file is ERR_IDEMPOTENCY_CONFLICT.
export async function applyCatalogImport(db: pg.ClientBase, key: string, items: CatalogImportItem[], canSetPrices: boolean, expect: CatalogPlan["counts"]) {
  const body = { items: items as unknown as Json, expect: expect as unknown as Json };
  const out = await runCommand<CatalogImportResult>(db, { command: "catalog_import", key, body }, async (c) => {
    const planned = await planCatalogImport(c, items, canSetPrices);
    if (!planned.ok) throw new ImportRowError("ERR_INVALID_INPUT", planned.issues[0].rowNo, planned.issues[0].code);
    // Review m6: the plan made now must be the one the person confirmed after the dry run.
    const n0 = planned.plan.counts;
    if (n0.create !== expect.create || n0.update !== expect.update || n0.unchanged !== expect.unchanged || n0.prices !== expect.prices) {
      throw new ImportRowError("ERR_VERSION_CONFLICT", 0, "plan_changed");
    }
    const byCode = new Map(items.map((i) => [i.code, i]));
    // Every version of the items to update, read once before the first write (2,000 rows were 2,000 reads under the clinic's lock). An item somebody
    // else changes after this read is refused below (m4), never overwritten.
    const versions = new Map<string, VersionRow[]>();
    const updates = planned.plan.rows.filter((r) => r.action === "update").map((r) => r.itemId!);
    if (updates.length > 0) for (const v of await versionsOf(c, updates)) versions.set(v.itemId, [...(versions.get(v.itemId) ?? []), v]);
    for (const r of planned.plan.rows) {
      const i = byCode.get(r.code)!;
      let itemId = r.itemId;
      try {
        if (r.action === "create") {
          const p = await publish(c, { kind: r.kind, code: r.code }, { name: i.name, tax_category: i.taxCategory ?? "taxable_service", tax_basis: i.taxBasis ?? NOT_REVIEWED, normal_price: i.normalPrice }, ITEM_REASON);
          if (p.state !== "active") throw new ImportRowError("ERR_VERSION_CONFLICT", r.rowNo); // review m5: never counted as done while in review
          itemId = p.itemId;
        } else if (r.action === "update") {
          const { fields, version } = updateFields(versions.get(itemId!) ?? [], i);
          const p = await publish(c, { itemId: itemId! }, fields, ITEM_REASON);
          // Review m4: catalog_publish locks the item only after the active version was read; a version committed in between
          // makes this one skip a number, so the import refuses instead of overwriting that edit. Review m5: active only.
          if (p.version !== version + 1 || p.state !== "active") throw new ImportRowError("ERR_VERSION_CONFLICT", r.rowNo);
        }
      } catch (e) {
        throw rowError(e, r.rowNo);
      }
      for (const p of r.prices.filter((x) => x.action === "set")) {
        try {
          await setBranchPrice(c, { itemId: itemId!, branchId: p.branchId, price: p.price, effectiveFrom: null, reason: PRICE_REASON });
        } catch (e) {
          throw rowError(e, p.rowNo);
        }
      }
    }
    const n = planned.plan.counts;
    return { created: n.create, updated: n.update, unchanged: n.unchanged, prices: n.prices };
  });
  if (!out.ok) throw out.error;
  return { ...out.result, replayed: out.replayed };
}
