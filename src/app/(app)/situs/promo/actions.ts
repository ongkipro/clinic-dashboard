"use server";
// Kode Promo & Voucher actions (/situs/promo; PR-77, UX-50; T-123).
// Promo codes apply at cashier and direct consented messages ONLY — never published on public pages.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { refusedFields, wholeOf } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { rupiahOf } from "../../../../modules/settings/spec";
import { known } from "../../kasir/retry";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { createPromoCode, type PromoTerms, setPromoCode, versionPromoCode } from "../../../../modules/promo/promo";

// values: the form's own fields after a refusal or an unknown outcome (every value of a repeated field), so the form fills again and a
// retry with the kept key is the same request (HYG-AUDIT-22 review L3). A saved code carries none: the form clears.
export type PromoActionState = { error?: string; ok?: string; n?: number; values?: Record<string, string[]>; fields?: Record<string, string> };
const FIELDS = ["promoId", "code", "quota", "validFrom", "validTo", "discountKind", "discountValue", "itemIds", "branchIds", "perPatientLimit", "maxDiscount", "minSpend", "payMethod", "payBank", "birthdayMonth", "days", "fromTime", "toTime", "firstTime", "withItemIds", "minItems"];
const keep = (f: FormData) => Object.fromEntries(FIELDS.map((k) => [k, f.getAll(k).filter((v): v is string => typeof v === "string")]));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// The promo definers raise "ERR_CODE: reason" (0097); the UI shows Indonesian copy, never the code (UI-5).
const REASON: Record<string, string> = {
  promo_code_reserved: "Awalan VCR- dipakai untuk voucher pasien. Pilih kode lain.",
  promo_code_taken: "Kode promo ini sudah dipakai. Pilih kode lain.",
  promo_terms: "Syarat kode promo belum benar. Periksa tanggal, potongan, item, cabang, dan syarat pemakaian.",
  promo_package_alone: "Paket selalu punya tagihan sendiri, jadi kode untuk paket tidak bisa memakai syarat item lain atau jumlah tindakan. Kosongkan syarat itu, atau pilih item yang bukan paket.",
  promo_medicine: "Obat tidak boleh dipromosikan. Hapus obat dari item kode ini.",
  package_not_sold_now: "Salah satu paket yang dipilih sudah tidak dijual. Muat ulang halaman, lalu pilih item lain.",
  promo: "Kode promo harus 3 sampai 32 huruf kapital, angka atau tanda hubung, dengan kuota minimal 1.",
  quota_below_used: "Kuota tidak boleh di bawah jumlah yang sudah terpakai.",
  quota: "Kuota harus 1 sampai 1.000.000.",
};
// the field a refusal of the database is about
const FIELD_OF: Record<string, string> = { promo_code_reserved: "code", promo_code_taken: "code", promo_medicine: "itemIds", package_not_sold_now: "itemIds", quota_below_used: "quota", quota: "quota" };
const CODE_COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengelola kode promo.",
  ERR_NOT_FOUND: "Item atau cabang yang dipilih tidak ditemukan.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_INVALID_INPUT: "Isian kode promo belum benar. Periksa lagi.",
  ERR_VERSION_CONFLICT: "Kode promo ini berubah setelah Anda membukanya. Muat ulang halaman, lalu coba lagi.",
};

async function runPromoAction(
  f: FormData,
  fn: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<PromoActionState>,
): Promise<PromoActionState & { unknown?: true }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: "Anda tidak memiliki akses ke kode promo.", unknown: true };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, unknown: true };
  try {
    return await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    // ERR_IDEMPOTENCY_CONFLICT is not a known answer (kasir/retry.ts `known`): the key was used with another body after an unknown
    // outcome, so the first post may have committed. It keeps the key (unknown) and shows the reload copy (HYG-AUDIT-48 review M1).
    if (e instanceof CommandError) {
      const reason = (e as { reason?: string }).reason ?? "";
      const error = REASON[reason] ?? CODE_COPY[e.code] ?? "Kode promo belum tersimpan. Periksa isian lalu coba lagi.";
      const field = REASON[reason] && FIELD_OF[reason];
      return known(e) ? { error, ...(field ? { fields: { [field]: error } } : {}) } : { error, unknown: true };
    }
    return { error: "Belum pasti tersimpan. Coba lagi, atau muat ulang halaman untuk memeriksa daftar kode.", unknown: true };
  }
}

// An answer of the database (saved, refused) and a malformed key move n, so the form mints a new key; an unknown outcome and a refusal
// before the database (`unknown`: the key may be the one of an unclear sending) keep it, so the retry replays instead of creating a
// second code (HYG-AUDIT-22, 96). A saved code opens (AU-money-21), so the
// form is gone and a second press can only replay the same save.
export async function createPromoAction(prev: PromoActionState, f: FormData): Promise<PromoActionState> {
  const r = await createPromo(f);
  if (r.id) redirect(`/situs/promo/${r.id}?tersimpan=1`);
  return answer(prev, r, f);
}

// The terms of a code, shared by Buat and Ubah Syarat (promo_version_insert re-checks every term), and what is wrong with each field: with one of them wrong the terms are not used.
type Wrong = Record<string, string | false | null>;
function parseTerms(f: FormData): { terms: PromoTerms; wrong: Wrong } {
  const validFrom = String(f.get("validFrom") ?? "").trim();
  const validTo = String(f.get("validTo") ?? "").trim();
  const discountKind = String(f.get("discountKind") ?? "percent");
  // Rupiah may arrive with thousand dots ("150.000"); whole numbers only.
  const discountValue = rupiahOf(String(f.get("discountValue") ?? ""));
  const itemIds = [...new Set(f.getAll("itemIds").map(String).filter(Boolean))];
  const branchIds = [...new Set(f.getAll("branchIds").map(String).filter(Boolean))];
  const limitRaw = String(f.get("perPatientLimit") ?? "").trim();
  const perPatientLimit = limitRaw ? wholeOf(limitRaw) : null;
  // null: left empty; NaN: not a whole amount of rupiah
  const amount = (k: string) => { const s = String(f.get(k) ?? "").trim(), v = rupiahOf(s); return s === "" ? null : Number.isSafeInteger(v) && v > 0 ? v : Number.NaN; };
  const maxDiscount = discountKind === "percent" ? amount("maxDiscount") : null;
  const minSpend = amount("minSpend");
  const asked = String(f.get("payMethod") ?? "").trim();
  const pay = asked === "bebas" ? "" : asked;
  const payBank = pay === "edc" ? String(f.get("payBank") ?? "").trim() || null : null;
  const birthdayMonth = f.get("birthdayMonth") === "1";
  // MF-2: every term here may stay empty
  const onDays = [...new Set(f.getAll("days").map(Number))];
  const fromTime = String(f.get("fromTime") ?? "").trim() || null, toTime = String(f.get("toTime") ?? "").trim() || null;
  const firstTime = f.get("firstTime") === "1";
  const withItemIds = [...new Set(f.getAll("withItemIds").map(String).filter(Boolean))];
  const minRaw = String(f.get("minItems") ?? "").trim();
  const minItems = minRaw ? wholeOf(minRaw) : null;
  const perPatientBad = perPatientLimit !== null && (!Number.isSafeInteger(perPatientLimit) || perPatientLimit < 1 || perPatientLimit > 1000);
  const ids = (x: string[]) => x.length <= 200 && x.every((v) => UUID.test(v));
  const wrong: Wrong = {
    discountKind: !["percent", "rupiah", "price"].includes(discountKind) && "Jenis potongan tidak dikenal. Pilih lagi.",
    discountValue: !Number.isSafeInteger(discountValue) || discountValue < 1 ? (discountKind === "price" ? "Harga promo harus lebih dari 0." : "Nilai potongan harus lebih dari 0.")
      : discountKind === "percent" && discountValue > 100 && "Potongan persen paling besar 100%.",
    maxDiscount: Number.isNaN(maxDiscount) && "Isi potongan paling banyak dalam rupiah, atau kosongkan.",
    minSpend: Number.isNaN(minSpend) && "Isi tagihan minimum dalam rupiah, atau kosongkan.",
    payMethod: !["", "edc", "qris"].includes(pay) && "Pilihan cara bayar tidak dikenal. Pilih lagi.",
    payBank: payBank !== null && (payBank.length < 2 || payBank.length > 40) && "Nama bank 2 sampai 40 huruf, atau kosongkan.",
    minItems: minItems !== null && (!Number.isInteger(minItems) || minItems < 2 || minItems > 50) && "Jumlah tindakan minimal 2 dan paling banyak 50, atau kosongkan.",
    days: !onDays.every((x) => Number.isInteger(x) && x >= 1 && x <= 7) && "Pilihan hari tidak dikenal. Pilih lagi.",
    fromTime: (fromTime ? !TIME.test(fromTime) : Boolean(toTime)) && "Isi jam mulai, atau kosongkan juga jam selesainya.",
    toTime: toTime ? (!TIME.test(toTime) || (fromTime !== null && toTime <= fromTime)) && "Jam selesai harus sesudah jam mulai, di hari yang sama." : fromTime && "Isi jam selesai, atau kosongkan juga jam mulainya.",
    itemIds: (itemIds.length < 1 || !ids(itemIds)) && "Pilih minimal satu item, paling banyak 200.",
    withItemIds: !ids(withItemIds) && "Pilihan item pasangan tidak dikenal. Pilih lagi.",
    validFrom: !DATE.test(validFrom) && "Isi tanggal mulai berlaku.",
    validTo: !DATE.test(validTo) ? "Isi tanggal terakhir berlaku." : DATE.test(validFrom) && validTo < validFrom && "Tanggal terakhir tidak boleh sebelum tanggal mulai.",
    perPatientLimit: perPatientBad && "Batas pemakaian per pasien harus 1 sampai 1.000, atau kosongkan bila tanpa batas.",
    branchIds: (branchIds.length > 50 || !ids(branchIds)) && "Pilihan cabang tidak dikenal. Pilih lagi.",
  };
  return { wrong, terms: { onDays: onDays.length === 7 ? [] : onDays, fromTime, toTime, firstTime, withItemIds, minItems, validFrom, validTo, discountKind: discountKind as PromoTerms["discountKind"], discountValue, maxDiscount, itemIds, branchIds, perPatientLimit, minSpend, payMethod: pay ? (pay as "edc" | "qris") : null, payBank, birthdayMonth } };
}
const quotaOf = (f: FormData) => {
  const n = rupiahOf(String(f.get("quota") ?? "")); // the same thousands dots
  return n < 10_000_000 ? n : Number.NaN;
};

async function createPromo(f: FormData): Promise<PromoActionState & { unknown?: true; id?: string }> {
  const code = String(f.get("code") ?? "").trim().toUpperCase();
  const quota = quotaOf(f);
  const key = String(f.get("idempotencyKey") ?? "").trim();

  if (!UUID.test(key)) return { error: "Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi." };
  const t = parseTerms(f);
  const no = refusedFields({
    code: !/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code) && "Kode promo harus 3 sampai 32 huruf kapital, angka atau tanda hubung.",
    ...t.wrong,
    quota: (!Number.isSafeInteger(quota) || quota < 1) && "Kuota minimal 1.",
  });
  if (no) return { ...no, unknown: true };

  let id: string | undefined;
  const res = await runPromoAction(f, async (db) => {
    id = await createPromoCode(db, key, code, quota, t.terms);
    return {};
  });
  if (res.error) return res;
  revalidatePath("/situs/promo");
  return { id };
}

// The n rule of every keyed promo form (HYG-AUDIT-22): an answer of the database moves n (a fresh key), an unknown outcome or a refusal before the database keeps it (the retry replays).
const answer = (prev: PromoActionState, r: PromoActionState & { unknown?: true }, f: FormData): PromoActionState =>
  "unknown" in r ? { error: r.error, fields: r.fields, n: prev.n ?? 0, values: keep(f) } : { ...r, n: (prev.n ?? 0) + 1, values: r.ok ? undefined : keep(f) };
const formKey = (f: FormData) => String(f.get("idempotencyKey") ?? "").trim();

// Ubah Syarat (19:128; HYG-AUDIT-48): new terms become the code's next version (promo_code_version); the old version stays frozen and the
// uses already taken keep their terms.
export async function versionPromoAction(prev: PromoActionState, f: FormData): Promise<PromoActionState> {
  const promoId = String(f.get("promoId") ?? "").trim();
  const key = formKey(f);
  if (!UUID.test(promoId)) return { ...prev, error: "Kode promo tidak ditemukan.", ok: undefined };
  if (!UUID.test(key)) return { ...prev, error: "Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.", ok: undefined };
  const t = parseTerms(f);
  const no = refusedFields(t.wrong);
  if (no) return answer(prev, { ...no, unknown: true }, f);
  const res = await runPromoAction(f, async (db) => {
    await versionPromoCode(db, key, promoId, t.terms);
    return { ok: "Syarat baru tersimpan. Pemakaian yang sudah tercatat tetap memakai syarat lama." };
  });
  if (res.ok) {
    revalidatePath("/situs/promo");
    revalidatePath(`/situs/promo/${promoId}`);
  }
  return answer(prev, res, f);
}

// Ubah Kuota (promo_code_set: never below the uses already taken).
export async function quotaPromoAction(prev: PromoActionState, f: FormData): Promise<PromoActionState> {
  const promoId = String(f.get("promoId") ?? "").trim();
  const key = formKey(f);
  const quota = quotaOf(f);
  if (!UUID.test(promoId)) return { ...prev, error: "Kode promo tidak ditemukan.", ok: undefined };
  if (!UUID.test(key)) return { ...prev, error: "Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.", ok: undefined };
  if (!Number.isSafeInteger(quota) || quota < 1 || quota > 1000000) return answer(prev, { ...refusedFields({ quota: REASON.quota }), unknown: true }, f);
  const res = await runPromoAction(f, async (db) => {
    await setPromoCode(db, key, promoId, { quota });
    return { ok: `Kuota diubah menjadi ${quota}.` };
  });
  if (res.ok) {
    revalidatePath("/situs/promo");
    revalidatePath(`/situs/promo/${promoId}`);
  }
  return answer(prev, res, f);
}

export async function togglePromoAction(prev: PromoActionState, f: FormData): Promise<PromoActionState> {
  const promoId = String(f.get("promoId") ?? "").trim();
  const active = f.get("nextActive") === "true";
  const key = formKey(f);
  if (!UUID.test(promoId)) return { ...prev, error: "Kode promo tidak ditemukan.", ok: undefined };
  if (!UUID.test(key)) return { ...prev, error: "Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.", ok: undefined };
  const res = await runPromoAction(f, async (db) => {
    await setPromoCode(db, key, promoId, { active });
    return { ok: active ? "Kode promo diaktifkan." : "Kode promo dinonaktifkan." };
  });
  if (res.ok) revalidatePath("/situs/promo");
  return answer(prev, res, f);
}
