"use server";
// Pengembalian Bahan decision (PR-17, DEC-072 (5); PLAN rank 25): the pharmacist receives a returned material into a depot or discards it. It
// refuses a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key (per return: rotated after a known answer,
// kept after an unknown outcome and after a refusal before the database call) and lets the database decide authority and what may go back.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { decideReturn } from "../../../../modules/inventory/materials/materials";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { known } from "../../kasir/retry";

// One state for the whole list: `id` is the return the answer is about, `n` counts the known answers per return.
export type DecideState = { id?: string; error?: string; ok?: string; n?: Record<string, number> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya apoteker cabang ini yang memutuskan pengembalian.",
  ERR_NOT_FOUND: "Pengembalian atau depot tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Pengembalian ini sudah diputuskan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Bahan ini tidak dapat kembali ke stok. Pilih Buang.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak melayani kunjungan.",
  ERR_IDEMPOTENCY_CONFLICT: "Keputusan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  ERR_STOCK_INSUFFICIENT: "Kemasan utuh batch ini di ruang tidak cukup, artinya vial sudah dibuka. Pilih Buang.",
  ERR_STOCK_UNFIT: "Batch ini kedaluwarsa, ditahan, atau ditarik. Tidak dapat kembali ke stok.",
};
const REASON: Record<string, string> = {
  own_return: "Anda yang menyerahkan bahan ini, jadi apoteker lain yang memutuskan.",
  "destination depot": "Pilih depot yang aktif, selain depot ruang asalnya.",
  cold_unconfirmed: "Bahan ini disimpan dingin. Centang bahwa suhunya terjaga selama di ruang, atau pilih Buang.", // 0217 (STOCK-10)
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("apotek/pengembalian: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Keputusan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};

export async function decideAction(p: DecideState, f: FormData): Promise<DecideState> {
  const id = str(f, "return");
  const outcome = str(f, "outcome");
  const depot = str(f, "depot");
  const stay = (s: DecideState): DecideState => ({ ...s, id, n: p.n });
  const next = (s: DecideState): DecideState => ({ ...s, id, n: { ...p.n, [id]: (p.n?.[id] ?? 0) + 1 } });
  if (!UUID.test(id)) return stay({ error: COPY.ERR_NOT_FOUND });
  if (outcome !== "usable" && outcome !== "waste") return stay({ error: "Pilih Terima ke Stok atau Buang." });
  if (outcome === "usable" && !UUID.test(depot)) return stay({ error: "Pilih depot penerima." });
  const key = str(f, "key");
  if (!UUID.test(key)) return next({ error: "Periksa kembali isian." });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay({ error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay({ error: STALE_CONTEXT });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => decideReturn(db, key, id, outcome, outcome === "usable" ? depot : null, str(f, "cold") === "on"));
  } catch (e) {
    return known(e) ? next({ error: message(e) }) : stay({ error: message(e) });
  }
  revalidatePath("/apotek", "layout");
  return next({ ok: outcome === "usable" ? "Bahan diterima ke stok." : "Bahan dicatat dibuang." });
}
