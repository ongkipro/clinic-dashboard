"use server";
// Master Layanan actions (UX-25, PR-88, T-034): publish a service version with its durations,
// resources, staff eligibility, recipe, consent, aftercare and online-booking flag (Simpan, or Minta
// Review when a clinical or recipe change needs review), and withdraw the open review. Each refuses a
// form rendered in another context first (HYG-009 B2-1); the database decides roles, the review gates,
// the legal delegation floor and the item lock (DEC-046, DEC-047).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { CLINIC_CLOSED } from "../../../lib/refusal-text";
import { str, UUID } from "../../../lib/form";
import { cancelApproval } from "../../../modules/approvals/approvals";
import { CatalogError, type CatalogFields, publish } from "../../../modules/catalog/catalog";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { clinicIsPkp, joinBasis } from "../../../modules/tax/start";
import { QTY_HINT, parseWholeId, qtyField } from "../../../modules/import/sheet";
import { DP_TOO_HIGH, type FieldRefusal as Refused, outsideLimits } from "../katalog/limits";
import { unsure } from "../../../lib/unsure";

export type LayananState = { error?: string; ok?: string; fields?: Record<string, string>; values?: Record<string, string> };

const TAX = ["exempt_medical", "taxable_service", "taxable_goods", "non_object"] as const;
const SCOPES = ["guiding_bc", "closing_bc", "new_patient", "performer"] as const;
const MODES = ["performs", "supervised", "assists"];
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah Master Layanan.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_NOT_FOUND: "Layanan tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Kode sudah dipakai atau data sudah berubah. Muat ulang halaman.",
  catalog_review_pending: "Perubahan layanan ini masih menunggu review. Tunggu keputusannya atau tarik ajuannya dulu.",
  recipe_item: "Nama atau satuan salah satu bahan sudah berubah di stok, atau bahannya tidak dipakai lagi. Pilih lagi bahannya di Resep BHP.",
  delegation_floor: "Pilihan di Staf & Delegasi melewati batas hukum kategori ini, atau stafnya bukan tenaga klinis aktif. Pilih staf lain.",
  category_required: "Pilih kategori layanan sebelum mengatur staf yang boleh.",
  other_branch_eligibility: "Kategori ini tidak cocok dengan staf cabang lain yang sudah ditetapkan, atau Anda memilih staf cabang lain. Minta Owner atau Admin Pusat mengubahnya.",
  dp_not_below_price: DP_TOO_HIGH,
  changed_since: "Layanan ini berubah setelah Anda membukanya, jadi isian ini belum disimpan. Buka halamannya di tab lain untuk melihat isinya sekarang.",
  ERR_INVALID_INPUT: "Periksa lagi isiannya: ada nilai yang belum benar.",
};

// Whole rupiah, count or minutes by the one number rule (DEC-192: "." groups thousands, so "1.5" and "1.00" are refused), empty = null.
function whole(f: FormData, k: string): number | null | "bad" {
  const s = str(f, k);
  if (s === "") return null;
  return parseWholeId(s, 9_999_999_999_999) ?? "bad";
}

const NUMBERS = {
  normal_price: "Harga normal", control_count: "Kontrol gratis", control_validity_days: "Masa berlaku kontrol", booking_dp_amount: "Nominal DP booking", min_dp_pct: "DP minimal",
  validity_days: "Masa berlaku", prep_min: "Persiapan", treatment_min: "Tindakan", buffer_min: "Jeda", recall_after_days: "Pengingat perawatan ulang", before_days: "Petunjuk sebelum tindakan",
};
const refused = (field: string, error: string, atField = "Wajib diisi."): Refused => ({ error, fields: { [field]: atField } });

// What the form says, with every refusal met while reading it; a refused field stands empty in `fields`.
function fieldsOf(f: FormData): { fields: CatalogFields; wrong: Refused[] } {
  const wrong: Refused[] = [];
  const n = {} as Record<keyof typeof NUMBERS, number | null>;
  const dpOn = f.get("booking_dp_enabled") === "1";
  for (const k of Object.keys(NUMBERS) as (keyof typeof NUMBERS)[]) {
    const x = k === "booking_dp_amount" && !dpOn ? null : whole(f, k); // an amount behind an unticked box is not read
    if (x === "bad") wrong.push(refused(k, `${NUMBERS[k]}: tulis angka bulat, titik hanya pemisah ribuan (mis. 150.000).`, "Tulis angka bulat."));
    n[k] = x === "bad" ? null : x;
  }
  if (n.normal_price === null) wrong.push(refused("normal_price", "Isi harga normal."));
  for (const k of ["prep_min", "treatment_min", "buffer_min"] as const) if (n[k] === null) wrong.push(refused(k, "Isi durasi persiapan, tindakan dan jeda (menit)."));
  if (n.recall_after_days !== null && (n.recall_after_days < 1 || n.recall_after_days > 730)) wrong.push(refused("recall_after_days", "Pengingat perawatan ulang 1 sampai 730 hari, atau kosongkan.", "1 sampai 730, atau kosong."));
  const tax = str(f, "tax_category");
  if (!(TAX as readonly string[]).includes(tax)) wrong.push(refused("tax_category", "Pilih kategori pajak.", "Wajib dipilih."));
  // Recipe rows: material, quantity (comma or dot decimals), unit; an empty row is skipped.
  const formula: { material: string; qty: number; unit: string; stock_item_id?: string }[] = [];
  for (let i = 0; f.has(`bhp_material_${i}`); i++) {
    const material = str(f, `bhp_material_${i}`);
    const qty = qtyField(str(f, `bhp_qty_${i}`), 3); // round 4: one quantity rule ("." thousands, "," decimal)
    const unit = str(f, `bhp_unit_${i}`);
    const item = str(f, `bhp_item_${i}`); // the stock item chosen, with its name and unit (GW-5); "" or "free" = written in own words
    if (!material && !qty && !unit) continue;
    if (!material || !unit || !/^\d{1,6}(\.\d{1,3})?$/.test(qty) || Number(qty) <= 0) {
      const field = !material ? (f.has(`bhp_item_${i}`) && item !== "free" ? "item" : "material") : !unit ? "unit" : "qty";
      wrong.push(refused(`bhp_${field}_${i}`, `Setiap baris resep BHP perlu bahan, jumlah lebih dari 0 (paling banyak 3 desimal) dan satuan. ${QTY_HINT}`, field === "qty" ? "Lebih dari 0." : "Wajib diisi."));
      continue;
    }
    formula.push({ material, qty: Number(qty), unit, ...(UUID.test(item) ? { stock_item_id: item } : {}) });
  }
  const eligibility: { role?: string; staff_id?: string; mode: string }[] = [];
  for (const [k, v] of f.entries()) {
    if (typeof v !== "string" || !MODES.includes(v)) continue;
    if (k.startsWith("elig_role_")) eligibility.push({ role: k.slice(10), mode: v });
    else if (k.startsWith("elig_staff_") && UUID.test(k.slice(11))) eligibility.push({ staff_id: k.slice(11), mode: v });
  }
  const fields: CatalogFields = {
    name: str(f, "name"),
    tax_category: tax as CatalogFields["tax_category"],
    tax_basis: joinBasis(str(f, "tax_basis"), tax === "exempt_medical" ? str(f, "tax_by") : ""),
    normal_price: n.normal_price ?? Infinity,
    control_count: n.control_count ?? 0,
    control_validity_days: n.control_validity_days,
    booking_dp_enabled: dpOn,
    booking_dp_amount: n.booking_dp_amount,
    booking_dp_new_only: dpOn && f.get("booking_dp_new_only") === "1",
    min_dp_pct: n.min_dp_pct,
    installments_allowed: f.get("installments_allowed") === "1",
    validity_days: n.validity_days,
    commission_scope: f.getAll("commission_scope").filter((x): x is string => typeof x === "string" && (SCOPES as readonly string[]).includes(x)),
    indications: str(f, "indications") || null,
    contraindications: str(f, "contraindications") || null,
    consent_template: str(f, "consent_template") || null,
    delegation: str(f, "delegation") || null,
    category: str(f, "category") || null,
    prep_min: n.prep_min!,
    treatment_min: n.treatment_min!,
    buffer_min: n.buffer_min!,
    online_bookable: f.get("online_bookable") === "1",
    aftercare_text: str(f, "aftercare_text") || null,
    before_text: str(f, "before_text") || null,
    before_days: n.before_days,
    recall_after_days: n.recall_after_days,
    resources: f.getAll("resource").filter((x): x is string => typeof x === "string" && /^(room|device):[a-z_]{2,32}$/.test(x))
      .map((x) => ({ kind: x.split(":")[0] as "room" | "device", code: x.split(":")[1] })),
    eligibility,
    material_formula: formula,
  };
  return { fields, wrong };
}

function keep(f: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of f.entries()) if (typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$")) out[k] = out[k] !== undefined ? `${out[k]}\n${v}` : v;
  return out;
}

export async function publishServiceAction(_p: LayananState, f: FormData): Promise<LayananState> {
  const itemId = str(f, "item");
  const code = str(f, "code");
  const reason = str(f, "reason");
  if (itemId && !UUID.test(itemId)) return { error: COPY.ERR_NOT_FOUND, values: keep(f) };
  const { fields, wrong } = fieldsOf(f);
  if (!itemId && !/^[A-Za-z0-9][A-Za-z0-9-]{1,31}$/.test(code)) wrong.unshift(refused("code", "Isi kode layanan (huruf, angka, tanda hubung).", "Huruf, angka, tanda hubung; minimal 2."));
  if (itemId && !/^\d{1,9}$/.test(str(f, "seen"))) return { error: "Formulir kedaluwarsa. Muat ulang halaman.", values: keep(f) }; // which version it was drawn from
  const after: Refused[] = [];
  if (reason.length < 3 || [...reason].length > 500) after.push(refused("reason", "Tulis alasan perubahan, 3 sampai 500 huruf.", "3 sampai 500 huruf."));
  const no = outsideLimits(fields, wrong, after);
  if (no) return { ...no, values: keep(f) };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, values: keep(f) };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, values: keep(f) };
  let result;
  try {
    result = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      if (fields.tax_category === "exempt_medical" && str(f, "tax_by").length < 3 && await clinicIsPkp(db)) return null;
      return publish(db, itemId ? { itemId } : { kind: "service", code }, fields, reason, itemId ? Number(str(f, "seen")) : undefined);
    });
  } catch (e) {
    if (e instanceof CatalogError && e.reason) return { error: COPY[e.reason] ?? COPY.ERR_INVALID_INPUT, fields: e.reason === "category_required" ? { category: "Wajib dipilih." } : e.reason === "dp_not_below_price" ? { booking_dp_amount: "Terlalu besar." } : undefined, values: keep(f) };
    // A new item's only conflict is its code (catalog_publish).
    if (!itemId && e instanceof CommandError && e.code === "ERR_VERSION_CONFLICT") return { ...refused("code", "Kode ini sudah dipakai. Bila Anda baru saja menyimpannya, cari dulu di Katalog. Bila belum, tulis kode lain.", "Sudah dipakai."), values: keep(f) };
    if (e instanceof CommandError) return { error: COPY[e.code] ?? COPY.ERR_FORBIDDEN, values: keep(f) };
    return { error: unsure("layanan publish", e), values: keep(f) };
  }
  if (!result) return { ...refused("tax_by", "Tulis siapa di klinik yang bertanggung jawab atas pilihan bebas PPN ini.", "Wajib untuk klinik PKP."), values: keep(f) };
  revalidatePath("/layanan");
  revalidatePath("/katalog");
  // No result code in the URL (T-028 lesson): the detail page shows the real state.
  redirect(`/layanan/${result.itemId}`);
}

// Withdraw the open review of a pending version (the requester): the trigger cancels the other open
// review and withdraws the version (DEC-047 (2)).
export async function withdrawServiceAction(_p: LayananState, f: FormData): Promise<LayananState> {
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
    return { error: unsure("layanan", e) };
  }
  revalidatePath("/layanan");
  revalidatePath(`/layanan/${itemId}`);
  revalidatePath("/katalog");
  return { ok: "Ajuan ditarik. Data yang sekarang tetap berlaku." };
}
