"use server";
// Sisa Bahan action (PR-16, PR-17; PLAN rank 25): what is left of an issued request goes back to the pharmacist (returnLeftovers) or is discarded
// in the room with a reason (wasteMaterials). It refuses a form rendered in another context first (HYG-009 B2-1), carries the form's
// idempotency key (rotated after a known answer: n; kept after an unknown outcome and after a refusal before the database call) and lets the
// database decide authority, quantities and batches.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { getLeftover } from "../../../../modules/inventory/materials/leftovers";
import { MaterialError, returnLeftovers, type UseLine, wasteMaterials } from "../../../../modules/inventory/materials/materials";
import { QTY_HINT, qtyField } from "../../../../modules/import/sheet";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { known } from "../../kasir/retry";
import { CONDITION_LABEL } from "./labels";

// n counts the known answers (a new idempotency key), saved the entries stored (a cleared form): a refusal keeps what was filled in.
export type LeftoverFormState = { error?: string; ok?: string; n?: number; saved?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat mencatat sisa bahan.",
  ERR_NOT_FOUND: "Permintaan bahan ini tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Sisa bahan ini sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak melayani kunjungan.",
  ERR_IDEMPOTENCY_CONFLICT: "Catatan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  ERR_STOCK_UNFIT: "Batch ini sedang menunggu persetujuan untuk dibuang, jadi tidak perlu dicatat lagi. Muat ulang halaman.",
  ERR_STOCK_INSUFFICIENT: "Jumlah melebihi sisa yang tercatat. Periksa jumlah dan batch.",
};
const REASON: Record<string, string> = {
  not_ready: "Bahan ini masih untuk tindakan. Simpan hasil tindakan dulu, baru catat sisanya.",
  part_vial: "Jumlah itu hanya sebagian isi vial, artinya vial sudah dibuka. Pilih Sudah dibuka, atau buang di ruang.",
  not_sealed: "Vial utuh di ruang tidak sebanyak itu. Kurangi jumlahnya, atau pilih batch lain. Untuk vial yang sudah dibuka, pilih Sudah dibuka.",
  gone: "Sebagian sisa ini sudah tidak ada di ruang: sudah dibuang apoteker atau dikoreksi saat hitung stok. Muat ulang halaman.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const next = (p: LeftoverFormState, s: LeftoverFormState): LeftoverFormState => ({ saved: p.saved, ...s, n: (p.n ?? 0) + 1 });
const stay = (p: LeftoverFormState, s: LeftoverFormState): LeftoverFormState => ({ saved: p.saved, ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("ruang/sisa: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Catatan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};

export async function leftoverAction(p: LeftoverFormState, f: FormData): Promise<LeftoverFormState> {
  const request = str(f, "request");
  const to = str(f, "to");
  const condition = str(f, "condition") as keyof typeof CONDITION_LABEL;
  const reason = str(f, "reason");
  if (!UUID.test(request)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (to !== "return" && to !== "waste") return stay(p, { error: "Pilih kembalikan ke apoteker atau buang di ruang." });
  if (to === "return" && !Object.hasOwn(CONDITION_LABEL, condition)) return stay(p, { error: "Pilih kondisi bahan." });
  if (to === "waste" && (reason.length < 3 || reason.length > 500)) return stay(p, { error: "Tulis alasan dibuang (minimal 3 huruf)." });
  const lines: UseLine[] = [];
  for (const [k, v] of f.entries()) {
    const m = /^q:([0-9a-f-]{36})$/i.exec(k);
    if (!m || typeof v !== "string" || v.trim() === "") continue;
    const quantity = qtyField(v);
    if (!QTY.test(quantity)) return stay(p, { error: `Jumlah sisa tidak valid. ${QTY_HINT}` });
    if (Number(quantity) === 0) continue; // this material stays as it is
    const batch = str(f, `b:${m[1]}`);
    lines.push({ itemId: m[1], quantity, batchId: UUID.test(batch) ? batch : null });
  }
  if (lines.length === 0) return stay(p, { error: "Isi jumlah sisa paling sedikit satu bahan." });
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  try {
    await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const r = await getLeftover(db, request);
      if (!r.ready) throw new MaterialError("ERR_VERSION_CONFLICT", "not_ready");
      if (to === "waste") return wasteMaterials(db, key, request, { reason, lines });
      return returnLeftovers(db, key, request, { condition, lines });
    });
  } catch (e) {
    return known(e) ? next(p, { error: message(e) }) : stay(p, { error: message(e) });
  }
  revalidatePath("/ruang", "layout");
  return next(p, { saved: (p.saved ?? 0) + 1, ok: to === "waste" ? "Sisa bahan dicatat dibuang." : "Sisa bahan dikirim ke apoteker." });
}
