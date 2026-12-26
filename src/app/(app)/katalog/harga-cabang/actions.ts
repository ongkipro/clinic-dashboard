"use server";
// Harga Cabang actions (UX-25, PR-42, T-035): the Owner sets a branch price (or returns it to the
// normal price) from a date in the branch's timezone, and cancels a scheduled one. Each refuses a form
// rendered in another context first (HYG-009 B2-1); the database decides the role, the bounds and the
// effective time.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError, runCommand } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { cancelBranchPrice, effectiveFromDate, setBranchPrice } from "../../../../modules/catalog/prices/prices";
import { parseWholeId } from "../../../../modules/import/sheet";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { known } from "../../kasir/retry";
import { unsure } from "../../../../lib/unsure";

// unknown: the form keeps its key, since a sending under it may have been stored.
export type HargaState = { error?: string; ok?: string; fields?: Record<string, string>; values?: Record<string, string>; unknown?: true };

const KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner yang dapat mengubah harga cabang.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_NOT_FOUND: "Item atau cabang tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Sudah ada harga cabang mulai tanggal itu, atau harga ini sudah berlaku. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Isi harga minimal Rp1, tanggal berlaku paling lambat setahun ke depan, dan alasannya.",
};
type Why = "invalid" | "backdated" | "no-branch";
const DATE: Record<Why, HargaState> = {
  invalid: { error: "Pilih tanggal berlaku.", fields: { from: "Wajib dipilih." } },
  backdated: { error: "Tanggal berlaku paling cepat hari ini, menurut jam cabang.", fields: { from: "Hari ini atau sesudahnya." } },
  "no-branch": { error: COPY.ERR_NOT_FOUND },
};
class WrongDate extends Error { constructor(readonly why: Why) { super(why); } }
const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$"))) as Record<string, string>;

// Refused before the database: the key may be the one of an unclear sending, so it stays (`unknown`, HYG-AUDIT-96).
export async function setPriceAction(_p: HargaState, f: FormData): Promise<HargaState> {
  const itemId = str(f, "item");
  const branchId = str(f, "branch");
  const mode = str(f, "mode");
  const reason = str(f, "reason");
  const key = str(f, "key");
  if (!UUID.test(itemId)) return { error: COPY.ERR_NOT_FOUND };
  if (!KEY.test(key)) return { error: "Formulir kedaluwarsa. Muat ulang halaman.", values: keep(f) };
  if (!UUID.test(branchId)) return { error: "Pilih cabang.", values: keep(f), unknown: true };
  let price: number | null = null;
  if (mode !== "normal") {
    // The one number rule (DEC-192): "450.000" is 450000, "1.5" is refused, never read as 15.
    if (Number(str(f, "price").replace(/\D/g, "")) > 1_000_000_000_000) return { error: "Harga paling besar Rp1.000.000.000.000.", fields: { price: "Terlalu besar." }, values: keep(f), unknown: true };
    price = parseWholeId(str(f, "price"), 9_999_999_999_999);
    if (price === null || price < 1) {
      return { error: "Isi harga dalam rupiah, minimal Rp1. Untuk gratis, gunakan diskon atau pembebasan.", fields: { price: "Angka bulat, minimal 1." }, values: keep(f), unknown: true };
    }
  }
  if (reason.length > 500) return { error: "Alasan paling panjang 500 huruf.", fields: { reason: "Paling panjang 500 huruf." }, values: keep(f), unknown: true };
  if (reason.length < 3) return { error: "Tulis alasan perubahan harga.", fields: { reason: "Wajib diisi, minimal 3 huruf." }, values: keep(f), unknown: true };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, values: keep(f), unknown: true };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, values: keep(f), unknown: true };
  try {
    const result = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      // Keyed: the same sending twice stores one price, and never puts it back over a price somebody set in between.
      const out = await runCommand(db, { command: "catalog.branch_price_set", key, body: { itemId, branchId, price, from: str(f, "from"), reason } },
        async (c) => {
          // inside: a sending repeated after midnight gets its stored answer, not "tanggal sudah lewat"
          const from = await effectiveFromDate(c, branchId, str(f, "from"));
          if (typeof from === "string") throw new WrongDate(from);
          return (await setBranchPrice(c, { itemId, branchId, price, effectiveFrom: from, reason })).id;
        });
      return out.ok ? null : { error: COPY[out.error.code] ?? COPY.ERR_FORBIDDEN };
    });
    if (result) return { ...result, values: keep(f) };
  } catch (e) {
    if (e instanceof WrongDate) return { ...DATE[e.why], values: keep(f) };
    if (e instanceof CommandError) return { error: COPY[e.code] ?? COPY.ERR_FORBIDDEN, values: keep(f), ...(known(e) ? {} : { unknown: true as const }) };
    return { error: unsure("harga-cabang", e), values: keep(f), unknown: true };
  }
  revalidatePath("/katalog/harga-cabang");
  revalidatePath(`/katalog/harga-cabang/${itemId}`);
  // The branch stays selected for the next change (the form remounts from these values).
  return { ok: price === null ? "Harga cabang dijadwalkan kembali ke harga normal." : "Harga cabang tersimpan.", values: { branch: branchId } };
}

export async function cancelPriceAction(_p: HargaState, f: FormData): Promise<HargaState> {
  const id = str(f, "id");
  const itemId = str(f, "item");
  if (!UUID.test(id) || !UUID.test(itemId)) return { error: COPY.ERR_NOT_FOUND };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => cancelBranchPrice(db, id));
  } catch (e) {
    if (e instanceof CommandError) return { error: COPY[e.code] ?? COPY.ERR_FORBIDDEN };
    return { error: unsure("harga-cabang", e) };
  }
  revalidatePath("/katalog/harga-cabang");
  revalidatePath(`/katalog/harga-cabang/${itemId}`);
  return { ok: "Jadwal harga dibatalkan." };
}
