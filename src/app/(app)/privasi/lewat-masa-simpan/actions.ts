"use server";
// Lewat Masa Simpan (ACCESS-12, -13; 0264): a privacy officer clears one person whose keeping period is over. The database refuses it while no
// keeping rule is in force, and checks the period, open complaints and requests again. Context first, then the form's own key (HYG-AUDIT-95/96).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { clearExpired } from "../../../../modules/privacy/contacts/contacts";
import { nAfter } from "../../kasir/retry";
import { CONTACTS, TOLD } from "../calon-pasien/labels";
import { EXPIRED } from "./labels";

export type ExpireState = { error?: string; values?: { told?: string; nothing_open?: string }; n?: number };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner dan petugas pelindungan data yang dapat menghapus data ini.",
  ERR_NOT_FOUND: "Data ini tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data ini sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mengubah data.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  ERR_GATE_CLOSED: "Penghapusan berkala belum aktif, jadi tidak ada yang dihapus.",
  contact_is_patient: "Nomor ini sekarang milik pasien atau wali pasien, jadi datanya tetap disimpan.",
  contact_cleared: "Data orang ini sudah dihapus.",
  contact_complaint: "Masih ada keluhan dari chat ini yang belum selesai. Selesaikan dulu.",
  contact_processing: "Masih ada pesan nomor ini yang sedang masuk atau dikirim. Coba lagi beberapa menit lagi.",
  contact_asked: "Orang ini punya permintaan yang belum dijawab. Jawab dulu di Permintaan Calon Pasien.",
  contact_recent: "Orang ini baru saja menghubungi klinik lagi, jadi datanya tetap disimpan.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");

export async function expireAction(p: ExpireState, f: FormData): Promise<ExpireState> {
  const key = str(f, "key");
  const lead = str(f, "lead");
  const conversation = str(f, "conversation");
  const told = str(f, "told");
  const checked = f.get("nothing_open") === "on";
  const stay = (error: string, n = p.n ?? 0): ExpireState => ({ error, values: { told, nothing_open: checked ? "on" : "" }, n });
  if (!UUID.test(key)) return stay("Tekan tombolnya sekali lagi.", (p.n ?? 0) + 1);
  if (UUID.test(lead) === UUID.test(conversation)) return stay(COPY.ERR_NOT_FOUND);
  if (!Object.hasOwn(TOLD, told)) return stay("Pilih lewat apa orangnya sudah dikabari.");
  if (!checked) return stay("Pastikan dulu tidak ada pembayaran, keluhan, atau sengketa yang belum selesai.");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => clearExpired(db, key, { ...(lead ? { leadId: lead } : { conversationId: conversation }), told, nothingOpen: true }));
  } catch (e) {
    if (e instanceof CommandError) return stay(COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, nAfter(p, e));
    console.error("privasi: clearing by time failed", { error: e instanceof Error ? e.name : "unknown" });
    return stay("Belum pasti terhapus. Tekan lagi untuk memastikan.");
  }
  for (const path of [EXPIRED.href, CONTACTS.href, "/pesan", "/lead"]) revalidatePath(path);
  redirect(`${EXPIRED.href}?ok=1`);
}
