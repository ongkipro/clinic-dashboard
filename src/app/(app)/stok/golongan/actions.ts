"use server";
// Golongan Produk (P17, 0253): what a product is and what stands on its pack (pharmacist), and the clinic's own start date (pharmacist earlier, owner any).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { setPharmacyRules, setProfile } from "../../../../modules/inventory/groups";
import { setEndedStop } from "../../../../modules/inventory/registration";
import { setCosmeticHandover } from "../../../../modules/pharmacy/cosmetics";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import type { ProductGroup } from "../../../../modules/pharmacy/pharmacy";
import { RX_REASON } from "../../apotek/rx-reasons";
import { known, nAfter } from "../../kasir/retry";
import { GROUPS } from "./labels";

export type GroupFormState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah golongan produk.", ERR_NOT_FOUND: "Produk tidak ditemukan. Muat ulang halaman.", ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_VERSION_CONFLICT: "Data ini baru saja berubah. Muat ulang halaman, lalu coba lagi.", ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE, ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
};
async function run(p: GroupFormState, f: FormData, ok: string, fn: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0], key: string) => Promise<unknown>): Promise<GroupFormState> {
  const key = str(f, "key");
  const values = Object.fromEntries([...f].filter(([k, v]) => typeof v === "string" && k !== "key" && !k.startsWith("$"))) as Record<string, string>;
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT, values, n: (p.n ?? 0) + 1 };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, values, n: p.n ?? 0 };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, values, n: p.n ?? 0 };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    const error = e instanceof CommandError ? RX_REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_INVALID_INPUT : unsure("stok", e, "Belum pasti tersimpan. Muat ulang untuk melihat keadaannya.");
    return { error, values, n: known(e) ? nAfter(p, e) : p.n ?? 0 };
  }
  revalidatePath("/stok", "layout");
  revalidatePath("/apotek", "layout");
  return { ok, n: (p.n ?? 0) + 1 };
}

export async function profileAction(p: GroupFormState, f: FormData): Promise<GroupFormState> {
  const item = str(f, "item");
  const group = str(f, "group");
  const values = Object.fromEntries([...f].filter(([, v]) => typeof v === "string")) as Record<string, string>;
  if (!UUID.test(item)) return { error: COPY.ERR_NOT_FOUND, n: p.n ?? 0 };
  if (!(GROUPS as readonly string[]).includes(group)) return { error: "Pilih golongan produk.", values, n: p.n ?? 0 };
  const held = str(f, "no_pack_number") === "on";
  return run(p, f, held ? "Tersimpan. Semua batch produk ini ditahan sampai nomor izin edarnya dicatat." : "Golongan produk tersimpan.", (db, key) => setProfile(db, key, item, {
    group: group as ProductGroup, injectable: str(f, "injectable") === "on", noPackNumber: held, maker: str(f, "maker"), form: str(f, "form"), strength: str(f, "strength"), packContent: str(f, "pack_content"),
  }));
}
/** P3B (0328): the clinic's own pharmacist, or its responsible person while no pharmacist works there, answers for this choice with name and date. */
export async function cosmeticsAction(p: GroupFormState, f: FormData): Promise<GroupFormState> {
  const on = str(f, "on") === "1";
  if (on && str(f, "agree") !== "on") return { error: "Centang dulu bahwa Anda yang bertanggung jawab atas pilihan ini.", n: p.n ?? 0 };
  return run(p, f, on ? "Aktif. Front office dan dokter melihatnya di Serahkan Produk." : "Dimatikan. Produk kembali diserahkan apoteker.", (db, key) => setCosmeticHandover(db, key, on));
}
/** 0388: off by default. The clinic's own pharmacist answers for it with name and date. */
export async function endedStopAction(p: GroupFormState, f: FormData): Promise<GroupFormState> {
  const on = str(f, "on") === "1";
  if (on && str(f, "agree") !== "on") return { error: "Centang dulu bahwa Anda yang bertanggung jawab atas pilihan ini.", n: p.n ?? 0 };
  return run(p, f, on ? "Aktif. Produk yang izin edarnya berakhir tidak dijual lagi selama aturan golongan berlaku." : "Dimatikan. Kasir dan penerima barang tetap diberi peringatan.", (db, key) => setEndedStop(db, key, on));
}
export async function rulesAction(p: GroupFormState, f: FormData): Promise<GroupFormState> {
  const end = str(f, "end") === "1";
  const date = str(f, "starts_on");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: RX_REASON.starts_on, n: p.n ?? 0 };
  return run(p, f, end ? "Aturan dihentikan mulai tanggal itu." : "Tanggal mulai tersimpan.", (db, key) => setPharmacyRules(db, key, date, !end));
}
