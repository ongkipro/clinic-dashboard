"use server";
// Settle one product handed over without a bill (0256): finance; the database decides who, what may be chosen and that it happens once.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { settleHandover } from "../../../../../modules/accounting/ledger/ledger";
import { STALE_CONTEXT, staleContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../../modules/vendor/profile/profile";
import { nAfter } from "../../../kasir/retry";
import type { FormState } from "../actions";
import { CAUSE, type Cause } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASON: Record<string, string> = {
  already_settled: "Produk ini sudah diselesaikan atau menunggu keputusan Owner. Muat ulang halaman.",
  already_billed: "Produk ini sudah ditagih. Muat ulang halaman.",
  visit_open: "Kunjungannya masih terbuka. Tagih produk ini seperti biasa di Kasir.",
  whole_units: "Jumlahnya utuh, jadi bukan sebagian isi kemasan. Pilih yang lain.",
  bill_line: "Baris tagihan itu sudah dipakai atau bukan untuk produk dan pasien yang sama. Muat ulang halaman.",
};
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Keuangan yang dapat menyelesaikan produk ini.", ERR_NOT_FOUND: "Penyerahan ini tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.", ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");

export async function settleAction(p: FormState, f: FormData): Promise<FormState> {
  const stay = (error: string): FormState => ({ error, n: p.n ?? 0 });
  const [dispensingId, cause, note, line, key] = ["dispensing", "cause", "note", "line", "key"].map((k) => str(f, k));
  if (!UUID.test(dispensingId)) return stay(COPY.ERR_NOT_FOUND);
  if (!Object.hasOwn(CAUSE, cause)) return stay("Pilih yang terjadi.");
  if (cause === "billed_unlinked" && !UUID.test(line)) return stay("Pilih baris tagihannya.");
  if (note.length < 10 || note.length > 500) return stay("Tulis catatan, 10 sampai 500 huruf.");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT, n: (p.n ?? 0) + 1 };
  let state: string;
  try {
    ({ state } = await withTenantContext(await appPool(), rc.active.context, (db) =>
      settleHandover(db, key, { dispensingId, cause: cause as Cause, note, lineId: UUID.test(line) ? line : null })));
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return { error: "Klinik belum boleh menerima data sungguhan (persyaratan go-live belum lengkap).", n: nAfter(p, e) };
    if (e instanceof CommandError) return { error: REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, n: nAfter(p, e) };
    console.error("penyerahan: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.", n: nAfter(p, e) };
  }
  revalidatePath("/keuangan/buku-besar", "layout");
  return { ok: state === "pending" ? "Permintaan dikirim ke Owner." : "Diselesaikan. Harga modalnya masuk ke jurnal.", n: (p.n ?? 0) + 1 };
}
