"use server";
// Buat Tagihan for the rest or a repeat of a prescription (P17, 0253): the requests of one patient on one counter bill, then the bill opens.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { billPickups } from "../../../modules/pharmacy/pickups";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { RX_REASON } from "../apotek/rx-reasons";
import type { KasirFormState } from "./actions";
import { known, nAfter } from "./retry";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat membuat tagihan.", ERR_NOT_FOUND: "Permintaan ini tidak ditemukan di cabang ini. Muat ulang halaman.", ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.", ERR_IDEMPOTENCY_CONFLICT: "Aksi ini sudah dikirim dengan isi lain. Muat ulang halaman.", ERR_TENANT_SUSPENDED: "Klinik sedang tidak melayani kunjungan.",
};
const MORE: Record<string, string> = { price: "Harga obat ini belum diisi di Katalog & Harga.", special_item: "Obat ini ada di daftar khusus dan tidak dapat ditagih di sini." };
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) {
    const why = (e as { reason?: string }).reason ?? "";
    return RX_REASON[why] ?? MORE[why] ?? COPY[e.code] ?? COPY.ERR_VERSION_CONFLICT;
  }
  console.error("kasir: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};

export async function billPickupsAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const key = String(f.get("key") ?? "");
  const ids = f.getAll("pickup").map(String);
  if (!UUID.test(key) || ids.length === 0 || ids.length > 20 || ids.some((x) => !UUID.test(x))) return { error: COPY.ERR_INVALID_INPUT, n: (p.n ?? 0) + 1 };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n: p.n ?? 0 };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n: p.n ?? 0 };
  let invoice: string;
  try {
    invoice = (await withTenantContext(await appPool(), rc.active.context, (db) => billPickups(db, key, ids))).invoice_id;
  } catch (e) {
    return { error: message(e), n: known(e) ? nAfter(p, e) : p.n ?? 0 };
  }
  revalidatePath("/kasir", "layout");
  revalidatePath("/apotek", "layout");
  redirect(`/kasir/${invoice}`);
}
