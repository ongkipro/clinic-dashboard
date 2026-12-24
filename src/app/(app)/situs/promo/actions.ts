"use server";
// Kode Promo & Voucher actions (/situs/promo; PR-77, UX-50; T-123).
// Promo codes apply at cashier and direct consented messages ONLY — never published on public pages.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { known } from "../../kasir/retry";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { createPromoCode, type PromoTerms, setPromoCode, versionPromoCode } from "../../../../modules/promo/promo";

// values: the form's own fields after a refusal or an unknown outcome (every value of a repeated field), so the form fills again and a
// retry with the kept key is the same request (HYG-AUDIT-22 review L3). A saved code carries none: the form clears.
export type PromoActionState = { error?: string; ok?: string; n?: number; saved?: number; values?: Record<string, string[]> };
const FIELDS = ["promoId", "code", "quota", "validFrom", "validTo", "discountKind", "discountValue", "itemIds", "branchIds", "perPatientLimit", "maxDiscount", "minSpend", "payMethod", "payBank", "birthdayMonth"];
const keep = (f: FormData) => Object.fromEntries(FIELDS.map((k) => [k, f.getAll(k).filter((v): v is string => typeof v === "string")]));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// The promo definers raise "ERR_CODE: reason" (0097); the UI shows Indonesian copy, never the code (UI-5).
const REASON: Record<string, string> = {
  promo_code_reserved: "Awalan VCR- dipakai untuk voucher pasien. Pilih kode lain.",
  promo_code_taken: "Kode promo ini sudah dipakai. Pilih kode lain.",
  promo_terms: "Syarat kode promo belum benar. Periksa tanggal, potongan, item, cabang, dan syarat pemakaian.",
  promo_medicine: "Obat tidak boleh dipromosikan. Hapus obat dari item kode ini.",
  promo: "Kode promo harus 3 sampai 32 huruf kapital, angka atau tanda hubung, dengan kuota minimal 1.",
  quota_below_used: "Kuota tidak boleh di bawah jumlah yang sudah terpakai.",
  quota: "Kuota harus 1 sampai 1.000.000.",
};
const CODE_COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengelola kode promo.",
  ERR_NOT_FOUND: "Item atau cabang yang dipilih tidak ditemukan.",
  ERR_TENANT_SUSPENDED: "Akses klinik sedang dibatasi, jadi kode promo belum bisa diubah. Tanyakan ke Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan yang sama sedang diproses. Muat ulang halaman lalu periksa daftar kode.",
  ERR_INVALID_INPUT: "Isian kode promo belum benar. Periksa lagi.",
  ERR_VERSION_CONFLICT: "Kode promo ini berubah setelah Anda membukanya. Muat ulang halaman, lalu coba lagi.",
};

async function runPromoAction(
  f: FormData,
  fn: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<PromoActionState>,
): Promise<PromoActionState & { unknown?: true }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: "Anda tidak memiliki akses ke kode promo." };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    return await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    // ERR_IDEMPOTENCY_CONFLICT is not a known answer (kasir/retry.ts `known`): the key was used with another body after an unknown
    // outcome, so the first post may have committed. It keeps the key (unknown) and shows the reload copy (HYG-AUDIT-48 review M1).
    if (e instanceof CommandError) {
      const reason = (e as { reason?: string }).reason ?? "";
      const error = REASON[reason] ?? CODE_COPY[e.code] ?? "Kode promo belum tersimpan. Periksa isian lalu coba lagi.";
      return known(e) ? { error } : { error, unknown: true };
    }
    return { error: "Belum pasti tersimpan. Coba lagi, atau muat ulang halaman untuk memeriksa daftar kode.", unknown: true };
  }
}

// Every known answer (saved, refused, invalid) moves n, so the form mints a new key; an unknown outcome keeps n and the key, so
// the retry replays instead of creating a second code (HYG-AUDIT-22). `saved` counts saves (the form resets on a new one).
export async function createPromoAction(prev: PromoActionState, f: FormData): Promise<PromoActionState> {
  const r = await createPromo(f);
  if ("unknown" in r) return { error: r.error, n: prev.n ?? 0, saved: prev.saved ?? 0, values: keep(f) };
  return { ...r, n: (prev.n ?? 0) + 1, saved: (prev.saved ?? 0) + (r.ok ? 1 : 0), values: r.ok ? undefined : keep(f) };
}

// The terms of a code, shared by Buat and Ubah Syarat (promo_version_insert re-checks every term).
function parseTerms(f: FormData): { terms: PromoTerms } | { error: string } {
  const validFrom = String(f.get("validFrom") ?? "").trim();
  const validTo = String(f.get("validTo") ?? "").trim();
  const discountKind = String(f.get("discountKind") ?? "percent");
  // Rupiah may arrive with thousand dots ("150.000"); whole numbers only.
  const discountRaw = String(f.get("discountValue") ?? "").trim().replace(/\./g, "");
  const discountValue = /^\d{1,13}$/.test(discountRaw) ? Number(discountRaw) : Number.NaN;
  const itemIds = [...new Set(f.getAll("itemIds").map(String).filter(Boolean))];
  const branchIds = [...new Set(f.getAll("branchIds").map(String).filter(Boolean))];
  const limitRaw = String(f.get("perPatientLimit") ?? "").trim();
  const perPatientLimit = limitRaw ? Number.parseInt(limitRaw, 10) : null;
  // null: left empty; NaN: not a whole amount of rupiah
  const amount = (k: string) => { const s = String(f.get(k) ?? "").trim().replace(/\./g, ""); return s === "" ? null : /^\d{1,13}$/.test(s) && Number(s) > 0 ? Number(s) : Number.NaN; };
  const maxDiscount = discountKind === "percent" ? amount("maxDiscount") : null;
  const minSpend = amount("minSpend");
  const asked = String(f.get("payMethod") ?? "").trim();
  const pay = asked === "bebas" ? "" : asked;
  const payBank = pay === "edc" ? String(f.get("payBank") ?? "").trim() || null : null;
  const birthdayMonth = f.get("birthdayMonth") === "1";
  if (!DATE.test(validFrom) || !DATE.test(validTo) || validTo < validFrom) return { error: "Rentang tanggal berlaku belum benar." };
  if (discountKind !== "percent" && discountKind !== "rupiah") return { error: "Jenis potongan tidak dikenal. Pilih lagi." };
  if (!Number.isSafeInteger(discountValue) || discountValue < 1) return { error: "Nilai potongan harus lebih dari 0." };
  if (discountKind === "percent" && discountValue > 100) return { error: "Potongan persen paling besar 100%." };
  if (itemIds.length < 1 || itemIds.length > 200 || !itemIds.every((x) => UUID.test(x))) return { error: "Pilih minimal satu item, paling banyak 200." };
  if (branchIds.length > 50 || !branchIds.every((x) => UUID.test(x))) return { error: "Pilihan cabang tidak dikenal. Pilih lagi." };
  if (perPatientLimit !== null && (!Number.isSafeInteger(perPatientLimit) || perPatientLimit < 1 || perPatientLimit > 1000)) {
    return { error: "Batas pemakaian per pasien harus 1 sampai 1.000, atau kosongkan bila tanpa batas." };
  }
  if (Number.isNaN(maxDiscount)) return { error: "Isi potongan paling banyak dalam rupiah, atau kosongkan." };
  if (Number.isNaN(minSpend)) return { error: "Isi tagihan minimum dalam rupiah, atau kosongkan." };
  if (pay && pay !== "edc" && pay !== "qris") return { error: "Pilihan cara bayar tidak dikenal. Pilih lagi." };
  if (payBank && (payBank.length < 2 || payBank.length > 40)) return { error: "Nama bank 2 sampai 40 huruf, atau kosongkan." };
  return { terms: { validFrom, validTo, discountKind, discountValue, maxDiscount, itemIds, branchIds, perPatientLimit, minSpend, payMethod: pay ? (pay as "edc" | "qris") : null, payBank, birthdayMonth } };
}
const quotaOf = (f: FormData) => {
  const raw = String(f.get("quota") ?? "").trim().replace(/\./g, "");
  return /^\d{1,7}$/.test(raw) ? Number(raw) : Number.NaN;
};

async function createPromo(f: FormData): Promise<PromoActionState & { unknown?: true }> {
  const code = String(f.get("code") ?? "").trim().toUpperCase();
  const quota = quotaOf(f);
  const key = String(f.get("idempotencyKey") ?? "").trim();

  if (!UUID.test(key)) return { error: "Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi." };
  if (!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code)) return { error: "Kode promo harus 3 sampai 32 huruf kapital, angka atau tanda hubung." };
  if (!Number.isSafeInteger(quota) || quota < 1) return { error: "Kuota minimal 1." };
  const t = parseTerms(f);
  if ("error" in t) return t;

  const res = await runPromoAction(f, async (db) => {
    await createPromoCode(db, key, code, quota, t.terms);
    return { ok: `Kode promo ${code} tersimpan. Pakai di kasir atau kirim lewat pesan.` };
  });
  if (res.ok) revalidatePath("/situs/promo");
  return res;
}

// The n rule of every keyed promo form (HYG-AUDIT-22): a known answer moves n (a fresh key), an unknown outcome keeps it (the retry replays).
const answer = (prev: PromoActionState, r: PromoActionState & { unknown?: true }, f: FormData): PromoActionState =>
  "unknown" in r ? { error: r.error, n: prev.n ?? 0, values: keep(f) } : { ...r, n: (prev.n ?? 0) + 1, values: r.ok ? undefined : keep(f) };
const formKey = (f: FormData) => String(f.get("idempotencyKey") ?? "").trim();

// Ubah Syarat (19:128; HYG-AUDIT-48): new terms become the code's next version (promo_code_version); the old version stays frozen and the
// uses already taken keep their terms.
export async function versionPromoAction(prev: PromoActionState, f: FormData): Promise<PromoActionState> {
  const promoId = String(f.get("promoId") ?? "").trim();
  const key = formKey(f);
  if (!UUID.test(promoId)) return { ...prev, error: "Kode promo tidak ditemukan.", ok: undefined };
  if (!UUID.test(key)) return { ...prev, error: "Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.", ok: undefined };
  const t = parseTerms(f);
  if ("error" in t) return { error: t.error, n: (prev.n ?? 0) + 1, values: keep(f) };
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
  if (!Number.isSafeInteger(quota) || quota < 1 || quota > 1000000) return { error: "Kuota harus 1 sampai 1.000.000.", n: (prev.n ?? 0) + 1, values: keep(f) };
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
