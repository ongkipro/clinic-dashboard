"use server";
// P17 (0253): days of a medicine, a hand-over in parts, the rest and the repeats of a prescription, why a copy is made, and compounded medicines. The same
// rules as actions.ts: the form's own context, its idempotency key kept after an unknown outcome, the database decides role, branch and rounds.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { qtyField } from "../../../modules/import/sheet";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { compound, type CompoundForm, type Ingredient } from "../../../modules/pharmacy/compounding";
import { type CopyPurpose, makeCopy } from "../../../modules/pharmacy/copy";
import { cancelPickup, pickupList, type PickupRow, requestPickup, setSupplyDays, splitDispensing } from "../../../modules/pharmacy/pickups";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { known } from "../kasir/retry";
import { BLOCKER_LABEL } from "./labels";
import { MAX_INGREDIENTS } from "./rx-model";
import { RX_REASON } from "./rx-reasons";

// `values`: what was typed, given back with a refusal.
export type RxFormState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya apoteker yang dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak melayani kunjungan.",
  ERR_IDEMPOTENCY_CONFLICT: "Aksi ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  ERR_STOCK_INSUFFICIENT: "Stok bahan di depot itu tidak cukup.",
  ERR_STOCK_UNFIT: "Batch kedaluwarsa, ditahan, atau ditarik.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const typed = (f: FormData) => Object.fromEntries([...f].filter(([k, v]) => typeof v === "string" && !k.startsWith("$") && k !== "key")) as Record<string, string>;
const next = (p: RxFormState, s: RxFormState): RxFormState => ({ ...s, n: (p.n ?? 0) + 1 });
const stay = (p: RxFormState, f: FormData, error: string): RxFormState => ({ error, values: typed(f), n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) {
    const why = (e as { reason?: string }).reason ?? "";
    return RX_REASON[why] ?? (BLOCKER_LABEL as Record<string, string>)[why] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  console.error("apotek: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function run<T>(p: RxFormState, f: FormData, fn: (db: Db, key: string) => Promise<T>, said: (r: T) => string): Promise<RxFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: typed(f) });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, f, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, f, STALE_CONTEXT);
  let r: T;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    if (!known(e)) return stay(p, f, message(e));
    return next(p, { error: message(e), values: typed(f) });
  }
  revalidatePath("/apotek", "layout");
  revalidatePath("/pemeriksaan", "layout"); // P18: the doctor prints the prescription there
  return next(p, { ok: said(r) });
}
const whole = (s: string, max: number) => /^\d{1,6}$/.test(s) && Number(s) >= 1 && Number(s) <= max;

export async function daysAction(p: RxFormState, f: FormData): Promise<RxFormState> {
  const id = str(f, "dispensing");
  const days = str(f, "days");
  if (!UUID.test(id)) return stay(p, f, COPY.ERR_NOT_FOUND);
  if (!whole(days, 366)) return stay(p, f, RX_REASON.supply_days);
  return run(p, f, (db, key) => setSupplyDays(db, key, id, Number(days)), () => `Cukup untuk ${Number(days)} hari. Batch yang disarankan mengikuti lama pakai ini.`);
}

export async function splitAction(p: RxFormState, f: FormData): Promise<RxFormState> {
  const id = str(f, "dispensing");
  const quantity = str(f, "quantity");
  if (!UUID.test(id)) return stay(p, f, COPY.ERR_NOT_FOUND);
  if (!whole(quantity, 999_999)) return stay(p, f, RX_REASON.split_quantity);
  return run(p, f, (db, key) => splitDispensing(db, key, id, Number(quantity)), () => `Diserahkan ${Number(quantity)} sekarang. Sisanya tetap tercatat dan dapat diambil nanti.`);
}

export async function copyAction(p: RxFormState, f: FormData): Promise<RxFormState> {
  const id = str(f, "dispensing");
  const purpose = str(f, "purpose");
  if (!UUID.test(id)) return stay(p, f, COPY.ERR_NOT_FOUND);
  if (purpose !== "arsip" && purpose !== "beli_lain") return stay(p, f, RX_REASON.purpose);
  return run(p, f, (db, key) => makeCopy(db, key, id, purpose as CopyPurpose), () =>
    purpose === "arsip" ? "Tercatat sebagai salinan untuk arsip pasien. Resep tetap berjalan di sini." : "Tercatat untuk beli di tempat lain. Sisa resep ini ditutup di sini.");
}

export async function pickupAction(p: RxFormState, f: FormData): Promise<RxFormState> {
  const item = str(f, "item");
  const quantity = str(f, "quantity");
  if (!UUID.test(item)) return stay(p, f, COPY.ERR_NOT_FOUND);
  if (!whole(quantity, 999_999)) return stay(p, f, RX_REASON.pickup_quantity);
  const said = ["allergy", "pregnancy", "side_effects"].map((k) => [k, str(f, k)] as const);
  if (said.some(([, v]) => v !== "ya" && v !== "tidak")) return stay(p, f, "Tanyakan dan jawab ketiga pertanyaan.");
  const changed = Object.fromEntries(said.map(([k, v]) => [k, v === "ya"])) as { allergy: boolean; pregnancy: boolean; side_effects: boolean };
  const early = str(f, "early_reason");
  return run(p, f, (db, key) => requestPickup(db, key, item, { quantity: Number(quantity), changed, earlyReason: early || null }), (r) =>
    r.state === "doctor" ? "Belum bisa diberikan. Arahkan pasien ke dokter. Dokter menulis resep baru bila perlu." : "Diminta. Kasir membuat tagihannya di Jual Cepat, lalu obat ini muncul di Siapkan.");
}

export async function cancelPickupAction(p: RxFormState, f: FormData): Promise<RxFormState> {
  const id = str(f, "pickup");
  const reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, f, COPY.ERR_NOT_FOUND);
  if (reason.length < 3) return stay(p, f, "Tulis alasannya (minimal 3 huruf).");
  return run(p, f, (db, key) => cancelPickup(db, key, id, reason), () => "Permintaan dibatalkan.");
}

// Cari pasien (PR-76): the name travels in the body only and is never logged; the list goes back to the form.
export type PickupSearchState = { error?: string; rows?: PickupRow[]; q?: string };
export async function searchPickupsAction(_p: PickupSearchState, f: FormData): Promise<PickupSearchState> {
  const q = str(f, "q");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, q };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, q };
  if (q.length < 2 || q.length > 80) return { error: "Tulis minimal 2 huruf nama atau No. RM.", q };
  try {
    return { rows: (await withTenantContext(await appPool(), rc.active.context, (db) => pickupList(db, q))).rows, q };
  } catch (e) {
    if (e instanceof CommandError) return { error: COPY[e.code] ?? COPY.ERR_INVALID_INPUT, q };
    console.error("apotek: search failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Pencarian belum berhasil. Coba lagi.", q };
  }
}

// Buat Racikan: rows batch:<n> ("<batch>:<depot>") or name:<n> with unit:<n>, each with qty:<n>.
export async function compoundAction(p: RxFormState, f: FormData): Promise<RxFormState> {
  const id = str(f, "dispensing");
  const useBy = str(f, "use_by");
  const storage = str(f, "storage");
  const kind = str(f, "form");
  const form = kind === "setengah_padat" && str(f, "tanpa_air") === "on" ? "salep_tanpa_air" : kind; // P8
  if (!UUID.test(id)) return stay(p, f, COPY.ERR_NOT_FOUND);
  const ingredients: Ingredient[] = [];
  for (let i = 0; i < MAX_INGREDIENTS; i++) {
    const [batch, name, unit, raw] = [`batch:${i}`, `name:${i}`, `unit:${i}`, `qty:${i}`].map((k) => str(f, k));
    if (!batch && !name && !raw && !unit) continue;
    const quantity = qtyField(raw);
    if (!QTY.test(quantity) || Number(quantity) <= 0) return stay(p, f, `Isi jumlah bahan ke-${i + 1}.`);
    if (batch && batch !== "lain") {
      const [batchId, depotId] = batch.split(":");
      if (!UUID.test(batchId ?? "") || !UUID.test(depotId ?? "")) return stay(p, f, `Pilih bahan ke-${i + 1}.`);
      ingredients.push({ batchId, depotId, quantity });
    } else if (name && unit) ingredients.push({ name, quantity, unit });
    else return stay(p, f, `Pilih bahan ke-${i + 1} dari stok, atau tulis nama dan satuannya.`);
  }
  if (ingredients.length === 0) return stay(p, f, "Isi minimal satu bahan.");
  if (!DATE.test(useBy)) return stay(p, f, "Isi tanggal batas pakai.");
  if (storage !== "ruang" && storage !== "sejuk" && storage !== "dingin") return stay(p, f, "Pilih cara simpan.");
  if (!["setengah_padat", "salep_tanpa_air", "kering", "cair", "cair_pengawet"].includes(form)) return stay(p, f, RX_REASON.compounding_form);
  return run(p, f, (db, key) => compound(db, key, id, { useBy, storage, form: form as CompoundForm, reason: str(f, "use_by_reason") || null, ingredients }), () => "Racikan tercatat dan bahannya sudah keluar dari stok. Siapkan obatnya, lalu cetak etiketnya.");
}
