"use server";
// Katalog actions (UX-25, PR-41): publish a new version (Simpan / Minta Review) and withdraw a
// pending change (clinical or materials review, T-034) (the requester; through the approvals engine, which moves the version).
// Each refuses a form rendered in another context first (HYG-009 B2-1); the database decides roles,
// the clinical review gate and the item lock (DEC-046).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { CLINIC_CLOSED } from "../../../lib/refusal-text";
import { str, UUID } from "../../../lib/form";
import { cancelApproval } from "../../../modules/approvals/approvals";
import { CatalogError, type CatalogFields, publish } from "../../../modules/catalog/catalog";
import { saveItem, type Storage, StockError } from "../../../modules/inventory/stock";
import { parseWholeId } from "../../../modules/import/sheet";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { clinicIsPkp, joinBasis } from "../../../modules/tax/start";
import { STORAGE_LABEL } from "../stok/labels";
import { CONTENT_EDITORS } from "./data";
import { DP_TOO_HIGH, type FieldRefusal, outsideLimits } from "./limits";
import { unsure } from "../../../lib/unsure";

export type KatalogState = { error?: string; ok?: string; fields?: Record<string, string>; values?: Record<string, string> };

const KINDS = ["service", "product", "package", "material"] as const;
const TAX = ["exempt_medical", "taxable_service", "taxable_goods", "non_object"] as const;
const SCOPES = ["guiding_bc", "closing_bc", "new_patient", "performer"] as const;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah Katalog.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_NOT_FOUND: "Item tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Kode sudah dipakai atau data sudah berubah. Muat ulang halaman.",
  catalog_review_pending: "Perubahan item ini masih menunggu review. Tunggu keputusannya atau tarik ajuannya dulu.",
  delegation_floor: "Staf yang ditetapkan untuk layanan ini tidak lagi sesuai batas hukum. Ubah di Master Layanan, bagian Staf & Delegasi.",
  category_required: "Pilih kategori layanan di Master Layanan.",
  dp_not_below_price: DP_TOO_HIGH,
  changed_since: "Item ini berubah setelah Anda membukanya, jadi isian ini belum disimpan. Buka halamannya di tab lain untuk melihat isinya sekarang.",
  ERR_INVALID_INPUT: "Periksa lagi isiannya: ada nilai yang belum benar.",
};

// Whole rupiah or count by the one number rule (DEC-192: "." groups thousands, so "1.5" is refused, never read as 15), empty = null.
function whole(f: FormData, k: string): number | null | "bad" {
  const s = str(f, k);
  if (s === "") return null;
  return parseWholeId(s, 9_999_999_999_999) ?? "bad";
}
const NUMBERS = {
  normal_price: "Harga normal", control_count: "Kontrol gratis", control_validity_days: "Masa berlaku kontrol", booking_dp_amount: "Nominal DP booking",
  min_dp_pct: "DP minimal paket", validity_days: "Masa berlaku paket",
};
const refused = (field: string, error: string, atField = "Wajib diisi."): FieldRefusal => ({ error, fields: { [field]: atField } });

// What the form says, with every refusal met while reading it; a refused field stands empty in `fields`.
function fieldsOf(f: FormData): { fields: CatalogFields; wrong: FieldRefusal[] } {
  const wrong: FieldRefusal[] = [];
  const n = {} as Record<keyof typeof NUMBERS, number | null>;
  const dpOn = f.get("booking_dp_enabled") === "1";
  for (const k of Object.keys(NUMBERS) as (keyof typeof NUMBERS)[]) {
    const x = k === "booking_dp_amount" && !dpOn ? null : whole(f, k); // an amount behind an unticked box is not read
    if (x === "bad") wrong.push(refused(k, `${NUMBERS[k]}: tulis angka bulat, titik hanya pemisah ribuan (mis. 150.000).`, "Tulis angka bulat."));
    n[k] = x === "bad" ? null : x;
  }
  const tax = str(f, "tax_category");
  if (n.normal_price === null) wrong.push(refused("normal_price", "Isi harga normal."));
  if (!(TAX as readonly string[]).includes(tax)) wrong.push(refused("tax_category", "Pilih kategori pajak.", "Wajib dipilih."));
  const scopes = f.getAll("commission_scope").filter((x): x is string => typeof x === "string" && (SCOPES as readonly string[]).includes(x));
  const fields: CatalogFields = {
    name: str(f, "name"),
    tax_category: tax as CatalogFields["tax_category"],
    tax_basis: joinBasis(str(f, "tax_basis"), tax === "exempt_medical" ? str(f, "tax_by") : ""),
    normal_price: n.normal_price ?? Infinity,
    control_count: n.control_count ?? 0,
    control_validity_days: n.control_validity_days,
    booking_dp_enabled: dpOn,
    booking_dp_amount: n.booking_dp_amount,
    min_dp_pct: n.min_dp_pct,
    installments_allowed: f.get("installments_allowed") === "1",
    validity_days: n.validity_days,
    commission_scope: scopes,
    indications: str(f, "indications") || null,
    contraindications: str(f, "contraindications") || null,
    consent_template: str(f, "consent_template") || null,
    delegation: str(f, "delegation") || null,
  };
  return { fields, wrong };
}

function keep(f: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of f.entries()) if (typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$")) out[k] = out[k] !== undefined ? `${out[k]}\n${v}` : v;
  return out;
}

export async function publishAction(_p: KatalogState, f: FormData): Promise<KatalogState> {
  const itemId = str(f, "item");
  const kind = str(f, "kind");
  const code = str(f, "code");
  const reason = str(f, "reason");
  if (itemId && !UUID.test(itemId)) return { error: COPY.ERR_NOT_FOUND, values: keep(f) };
  const { fields, wrong } = fieldsOf(f);
  if (!itemId && (!(KINDS as readonly string[]).includes(kind) || !/^[A-Za-z0-9][A-Za-z0-9-]{1,31}$/.test(code))) wrong.unshift(refused("code", "Pilih jenis dan isi kode (huruf, angka, tanda hubung).", "Huruf, angka, tanda hubung; minimal 2."));
  if (itemId && !/^\d{1,9}$/.test(str(f, "seen"))) return { error: "Formulir kedaluwarsa. Muat ulang halaman.", values: keep(f) }; // which version it was drawn from
  const after: FieldRefusal[] = [];
  const stock = !itemId && (kind === "product" || kind === "material") && f.get("stock") === "1"
    ? { unit: str(f, "stock_unit"), storage: str(f, "stock_storage") as Storage, registrationNo: str(f, "stock_number") || null } : null;
  if (stock && !/^[a-zA-Z][a-zA-Z0-9.]{0,11}$/.test(stock.unit)) after.push(refused("stock_unit", "Tulis satuan pakai (misalnya ml, U, pcs).", stock.unit ? "Huruf dan angka, tanpa spasi." : "Wajib diisi."));
  if (reason.length < 3 || [...reason].length > 500) after.push(refused("reason", "Tulis alasan perubahan, 3 sampai 500 huruf.", "3 sampai 500 huruf."));
  const no = outsideLimits(fields, wrong, after);
  if (no) return { ...no, values: keep(f) };
  if (stock && !Object.hasOwn(STORAGE_LABEL, stock.storage)) return { error: COPY.ERR_INVALID_INPUT, values: keep(f) };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, values: keep(f) };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, values: keep(f) };
  let result;
  try {
    result = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      if (fields.tax_category === "exempt_medical" && str(f, "tax_by").length < 3 && await clinicIsPkp(db)) return null;
      const made = await publish(db, itemId ? { itemId } : { kind: kind as (typeof KINDS)[number], code }, fields, reason, itemId ? Number(str(f, "seen")) : undefined);
      // AU-goods-6: the stock item in the same transaction (both or none). The code of a new item is unique, so a second sending stops at publish.
      if (stock && made.state === "active") await saveItem(db, crypto.randomUUID(), null, { catalogItemId: made.itemId, ...stock, highValue: false, active: true });
      return made;
    });
  } catch (e) {
    if (e instanceof CatalogError && e.reason === "package_price") return { ...refused("normal_price", "Isi harga paket, lebih dari Rp0. Perawatan gratis dicatat di Kasir sebagai diskon dengan alasannya.", "Lebih dari Rp0."), values: keep(f) };
    if (e instanceof CatalogError && e.reason) return { error: COPY[e.reason] ?? COPY.ERR_FORBIDDEN, values: keep(f) };
    if (e instanceof StockError) return { ...(e.code === "ERR_FORBIDDEN" ? { error: "Peran Anda tidak dapat mencatat stok. Lepas centang Catat stoknya, lalu simpan lagi." } : refused("stock_number", "Data stoknya belum bisa disimpan. Periksa satuan dan nomor izin edarnya.", "Periksa nomornya.")), values: keep(f) };
    // A new item's only conflict is its code (catalog_publish).
    if (!itemId && e instanceof CommandError && e.code === "ERR_VERSION_CONFLICT") return { ...refused("code", "Kode ini sudah dipakai. Bila Anda baru saja menyimpannya, cari dulu di Katalog. Bila belum, tulis kode lain.", "Sudah dipakai."), values: keep(f) };
    if (e instanceof CommandError) return { error: COPY[e.code] ?? COPY.ERR_FORBIDDEN, values: keep(f) };
    return { error: unsure("katalog publish", e), values: keep(f) };
  }
  if (!result) return { ...refused("tax_by", "Tulis siapa di klinik yang bertanggung jawab atas pilihan bebas PPN ini.", "Wajib untuk klinik PKP."), values: keep(f) };
  revalidatePath("/katalog");
  // A new package holds nothing yet and cannot be sold (package_empty): its contents come next (N12).
  if (!itemId && kind === "package" && CONTENT_EDITORS.includes(rc.active.context.actingRole)) redirect(`/kasir/paket-saldo/isi-paket?versi=${result.versionId}`);
  // No result code in the URL (T-028 lesson): the detail page shows the item's real state (active
  // version, or the change waiting for clinical review).
  redirect(`/katalog/${result.itemId}`);
}

export async function withdrawAction(_p: KatalogState, f: FormData): Promise<KatalogState> {
  const approval = str(f, "approval");
  const itemId = str(f, "item");
  if (!UUID.test(approval) || !UUID.test(itemId)) return { error: COPY.ERR_NOT_FOUND };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => cancelApproval(db, approval));
  } catch (e) {
    if (e instanceof CommandError) return { error: e.code === "ERR_NOT_FOUND" ? "Ajuan ini sudah diputuskan atau bukan milik Anda. Muat ulang halaman." : COPY[e.code] ?? COPY.ERR_FORBIDDEN };
    return { error: unsure("katalog", e) };
  }
  revalidatePath("/katalog");
  revalidatePath(`/katalog/${itemId}`);
  return { ok: "Ajuan ditarik. Data yang sekarang tetap berlaku." };
}
