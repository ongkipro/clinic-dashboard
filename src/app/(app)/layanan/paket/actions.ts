"use server";
// Templat Paket actions: family sharing of a package template (PR-93, T-082; package_sharing_set: owner only; reason 3–500 characters), and
// stop selling it or sell it again (0664, package_sale_set: owner, admin pusat, manager; reason 3–200 characters). Refuses a form rendered in another context first (HYG-009 B2-1); per-mount idempotency key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { setPackageSale } from "../../../../modules/packages/on-sale";
import { setPackageSharing } from "../../../../modules/packages/sharing/sharing";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";

export type SharingState = { error?: string; ok?: string; n?: number };
export type SaleState = { error?: string; ok?: string; n?: number; values?: { reason?: string } };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner yang dapat mengubah berbagi keluarga.",
  ERR_NOT_FOUND: "Paket tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Tulis alasan, 3 sampai 500 huruf.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const SALE_COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner, Admin Pusat, atau Manajer yang dapat menghentikan atau membuka lagi penjualan paket.",
  ERR_NOT_FOUND: "Paket tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Tulis alasan, 3 sampai 200 huruf.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const SALE_REASON: Record<string, string> = {
  package_on_platform: "Paket ini masih ditawarkan di Voucher Platform. Owner, Admin Pusat, atau Marketing mengakhiri dulu penawarannya di sana, lalu penjualannya bisa dihentikan.",
};

export async function sharingAction(prev: SharingState, f: FormData): Promise<SharingState> {
  // Refused before the database: the key may be the one of an unclear sending, so it stays; only a malformed key draws a new one (HYG-AUDIT-96).
  const stay = prev.n ?? 0, n = stay + 1;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n: stay };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n: stay };
  const item = str(f, "item");
  const key = str(f, "key");
  const reason = str(f, "reason");
  const enabled = str(f, "enabled") === "1";
  if (!UUID.test(key)) return { error: COPY.ERR_NOT_FOUND, n };
  if (!UUID.test(item)) return { error: COPY.ERR_NOT_FOUND, n: stay };
  if (reason.length < 3 || reason.length > 500) return { error: COPY.ERR_INVALID_INPUT, n: stay };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => setPackageSharing(db, key, item, enabled, reason));
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return { error: "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.", n };
    if (e instanceof CommandError) return { error: COPY[e.code] ?? COPY.ERR_FORBIDDEN, n: nAfter(prev, e) };
    return { error: unsure("templat-paket", e), n: nAfter(prev, e) };
  }
  revalidatePath("/layanan/paket");
  return { ok: enabled ? "Paket ini sekarang boleh dibagi ke keluarga." : "Berbagi keluarga dimatikan untuk penjualan berikutnya.", n };
}

export async function saleAction(prev: SaleState, f: FormData): Promise<SaleState> {
  const stay = prev.n ?? 0, n = stay + 1;
  const reason = str(f, "reason");
  const values = { reason };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: SALE_COPY.ERR_FORBIDDEN, n: stay, values };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n: stay, values };
  const item = str(f, "item");
  const key = str(f, "key");
  const onSale = str(f, "on") === "1";
  if (!UUID.test(key)) return { error: SALE_COPY.ERR_NOT_FOUND, n, values };
  if (!UUID.test(item)) return { error: SALE_COPY.ERR_NOT_FOUND, n: stay, values };
  if (reason.length < 3 || reason.length > 200) return { error: SALE_COPY.ERR_INVALID_INPUT, n: stay, values };
  let res: { on_sale: boolean; changed: boolean };
  try {
    res = await withTenantContext(await appPool(), rc.active.context, (db) => setPackageSale(db, key, item, onSale, reason));
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return { error: "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.", n, values };
    if (e instanceof CommandError) {
      const r = (e as { reason?: string }).reason ?? "";
      return { error: SALE_REASON[r] ?? SALE_COPY[e.code] ?? SALE_COPY.ERR_FORBIDDEN, n: nAfter(prev, e), values };
    }
    return { error: unsure("templat-paket", e), n: nAfter(prev, e), values };
  }
  revalidatePath("/layanan/paket");
  revalidatePath("/katalog", "layout");
  revalidatePath("/kasir", "layout");
  const ok = res.changed
    ? onSale ? "Paket ini dijual lagi." : "Penjualan dihentikan. Paket yang sudah dibeli pasien tetap berlaku."
    : onSale ? "Paket ini memang sedang dijual." : "Paket ini memang sudah dihentikan.";
  return { ok, n };
}
