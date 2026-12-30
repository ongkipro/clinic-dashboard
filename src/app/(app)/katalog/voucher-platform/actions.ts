"use server";
// Voucher Platform actions (MF-6): Tambah Platform and its switch (owner), Tambah Penawaran and Akhiri (owner, Admin Pusat, Marketing).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { addPlatform, createOffer, endOffer, switchPlatform } from "../../../../modules/promo/platforms";
import { rupiahOf } from "../../../../modules/settings/spec";
import { nAfter } from "../../kasir/retry";

export type PlatformState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const REASON: Record<string, string> = {
  platform_name: "Nama platform 2 sampai 30 huruf atau angka.", platform_exists: "Platform ini sudah ada di daftar. Nyalakan lagi dari daftarnya.",
  platform_offer_exists: "Penawaran untuk tindakan dan harga ini sudah ada di platform itu.",
  package_not_sold_now: "Paket ini sudah tidak dijual. Pilih tindakan atau paket lain.",
};
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak bisa mengubah ini. Platform dinyalakan Owner.", ERR_NOT_FOUND: "Platform atau tindakannya tidak ditemukan. Muat ulang halaman.", ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.", ERR_TENANT_SUSPENDED: CLINIC_CLOSED, ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const keep = (f: FormData) => Object.fromEntries(["name", "item", "price"].map((k) => [k, str(f, k)]));
const no = (p: PlatformState, f: FormData, error: string): PlatformState => ({ error, n: p.n ?? 0, values: keep(f) }); // the key was not used: it stays
const badKey = (p: PlatformState, f: FormData): PlatformState => ({ ...no(p, f, COPY.ERR_INVALID_INPUT), n: (p.n ?? 0) + 1 }); // only a remount draws a valid one

async function run(p: PlatformState, f: FormData, fn: (db: Db) => Promise<unknown>, ok: string): Promise<PlatformState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n: p.n ?? 0 };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n: p.n ?? 0, values: keep(f) };
  try {
    await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    if (!(e instanceof CommandError)) return { error: unsure("voucher-platform", e), n: p.n ?? 0, values: keep(f) };
    return { error: REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_INVALID_INPUT, n: nAfter(p, e), values: keep(f) };
  }
  revalidatePath("/katalog/voucher-platform");
  revalidatePath("/kasir", "layout");
  return { ok, n: (p.n ?? 0) + 1 };
}

export async function addPlatformAction(p: PlatformState, f: FormData): Promise<PlatformState> {
  const key = str(f, "key"), name = str(f, "name").replace(/\s+/g, " ");
  if (!UUID.test(key)) return badKey(p, f);
  if (name.length < 2 || name.length > 30) return no(p, f, REASON.platform_name);
  return run(p, f, (db) => addPlatform(db, key, name), `${name} dinyalakan. Kasir sekarang bisa menerima vouchernya.`);
}
export async function switchPlatformAction(p: PlatformState, f: FormData): Promise<PlatformState> {
  const id = str(f, "platform"), on = str(f, "on") === "1";
  if (!UUID.test(id)) return no(p, f, COPY.ERR_NOT_FOUND);
  return run(p, f, (db) => switchPlatform(db, id, on), on ? "Platform dinyalakan. Kasir bisa menerima vouchernya lagi." : "Platform dimatikan. Kasir tidak menerima vouchernya lagi.");
}
export async function createOfferAction(p: PlatformState, f: FormData): Promise<PlatformState> {
  const key = str(f, "key"), platformId = str(f, "platform"), name = str(f, "name").replace(/\s+/g, " "), itemId = str(f, "item");
  const price = rupiahOf(str(f, "price"));
  if (!UUID.test(key)) return badKey(p, f);
  if (!UUID.test(platformId)) return no(p, f, COPY.ERR_INVALID_INPUT);
  if (name.length < 3 || name.length > 120) return no(p, f, "Nama penawaran 3 sampai 120 huruf, sama seperti di platformnya.");
  if (!UUID.test(itemId)) return no(p, f, "Pilih tindakan atau paketnya.");
  if (!Number.isSafeInteger(price) || price < 1) return no(p, f, "Isi harga di platform dalam rupiah.");
  return run(p, f, (db) => createOffer(db, key, { platformId, name, itemId, price }), "Penawaran disimpan. Kasir bisa memilihnya di tagihan.");
}
export async function endOfferAction(p: PlatformState, f: FormData): Promise<PlatformState> {
  const id = str(f, "offer");
  if (!UUID.test(id)) return no(p, f, COPY.ERR_NOT_FOUND);
  return run(p, f, (db) => endOffer(db, id), "Penawaran diakhiri. Tagihan yang sudah memakainya tidak berubah.");
}
