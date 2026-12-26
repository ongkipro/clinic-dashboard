"use server";
// The BC's answers at Diskusi Pilihan besides Konfirmasi (N01): a package the patient takes, "Pasien Tidak Membeli" with a reason, and taking either back.
// Each refuses a form rendered in another context first (HYG-009 B2-1); the database decides role, branch and state. The key rotates on a known answer
// and stays after an unknown outcome or a refusal before the database call (kasir/retry.ts).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { chooseItemAgain, choosePackage, recordNoPurchase, unchoosePackage, withdrawItem, withdrawNoPurchase } from "../../../modules/pharmacy/choices";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { nAfter } from "../kasir/retry";
import { isReason } from "./choices-labels";

export type ChoiceState = { error?: string; ok?: string; n?: number };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak mengubah pilihan pasien di kunjungan ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Keadaan kunjungan sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, string> = {
  visit_closed: "Kunjungan sudah ditutup.",
  doctor_not_done: "Dokter belum selesai memeriksa. Catat setelah pemeriksaan selesai.",
  not_a_package: "Item ini bukan paket.",
  package_not_sold_now: "Paket ini sedang tidak dijual. Tawarkan paket lain atau minta dokter mengubah rencana.",
  no_purchase_recorded: "Pasien tercatat tidak membeli. Tekan Pasien Jadi Membeli dulu.",
  package_already_chosen: "Paket ini sudah dipilih.",
  package_sold: "Paket ini sudah dijual di Kasir, jadi pilihannya tidak bisa dibatalkan.",
  no_purchase_reason: "Pilih alasannya dulu.",
  selection_confirmed: "Pilihan pasien sudah dikirim ke Kasir.",
  package_chosen: "Ada paket yang dipilih pasien. Batalkan pilihan paket dulu.",
  visit_billed: "Kunjungan ini sudah punya tagihan.",
  choice_billed: "Tagihan pilihan ini sudah terbit. Batalkan tagihannya di Kasir dulu, lalu ubah pilihannya.",
  choice_withdrawn: "Tindakan ini sudah tidak jadi dipilih. Muat ulang halaman.",
  choice_not_withdrawn: "Tindakan ini masih dipilih. Muat ulang halaman.",
  choice_started: "Tindakan ini sudah dimulai di ruang tindakan, jadi tetap ditagih.",
  choice_prepared: "Bahan tindakan ini sudah disiapkan apotek. Minta apotek mengembalikannya dulu.",
  choice_is_product: "Produk ditandai Tidak Diambil di Kasir.",
  item_not_in_plan: "Dokter sudah mengeluarkan tindakan ini dari rencana.",
  item_refused: "Pasien menolak tindakan ini secara tertulis, jadi tidak bisa dipilih lagi.",
  item_held: "Dokter menahan tindakan ini, jadi belum bisa dipilih lagi.",
  item_bought: "Tindakan ini sudah dipilih, dibayar atau dikerjakan di kunjungan lain.",
  "the BC of the visit changes the choice": "Kunjungan ini didampingi BC. BC yang mengubah pilihannya di Pendampingan.",
};
const stay = (p: ChoiceState, error: string): ChoiceState => ({ error, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("pendampingan choice", e);
};

async function run(p: ChoiceState, f: FormData, fn: (db: Db, key: string, visit: string) => Promise<unknown>, ok: string): Promise<ChoiceState> {
  const key = str(f, "key");
  const visit = str(f, "visit");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT, n: (p.n ?? 0) + 1 };
  if (!UUID.test(visit)) return stay(p, COPY.ERR_NOT_FOUND);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key, visit));
  } catch (e) {
    return { error: message(e), n: nAfter(p, e) };
  }
  revalidatePath(`/pendampingan/${visit}`);
  revalidatePath("/pendampingan");
  revalidatePath(`/pemeriksaan/${visit}`);
  revalidatePath(`/kasir/kunjungan/${visit}`);
  revalidatePath("/kasir");
  return { ok, n: (p.n ?? 0) + 1 };
}

// choose=1 marks the package, choose=0 takes the mark back.
export async function packageAction(p: ChoiceState, f: FormData): Promise<ChoiceState> {
  const item = str(f, "item");
  if (!UUID.test(item)) return stay(p, COPY.ERR_NOT_FOUND);
  return str(f, "choose") === "1"
    ? run(p, f, (db, key, visit) => choosePackage(db, key, visit, item), "Paket dipilih. Kasir melihatnya di daftar Paket dipilih.")
    : run(p, f, (db, key, visit) => unchoosePackage(db, key, visit, item), "Pilihan paket dibatalkan.");
}
export async function noPurchaseAction(p: ChoiceState, f: FormData): Promise<ChoiceState> {
  const reason = str(f, "reason");
  if (!isReason(reason)) return stay(p, REASON.no_purchase_reason);
  return run(p, f, (db, key, visit) => recordNoPurchase(db, key, visit, reason), "Dicatat: pasien tidak membeli.");
}
export async function withdrawNoPurchaseAction(p: ChoiceState, f: FormData): Promise<ChoiceState> {
  return run(p, f, (db, key, visit) => withdrawNoPurchase(db, key, visit), "Catatan dibatalkan. Pasien bisa memilih lagi.");
}
/** Ubah Pilihan: take=0 takes a chosen treatment back, take=1 chooses it again. */
export async function changeItemAction(p: ChoiceState, f: FormData): Promise<ChoiceState> {
  const item = str(f, "item");
  if (!UUID.test(item)) return stay(p, COPY.ERR_NOT_FOUND);
  return str(f, "take") === "1"
    ? run(p, f, (db, key, visit) => chooseItemAgain(db, key, visit, item), "Dipilih lagi. Kasir menagihnya.")
    : run(p, f, (db, key, visit) => withdrawItem(db, key, visit, item), "Dicatat tidak jadi. Tidak ditagih, dan tetap ada di rencana dokter.");
}
