"use server";
// Sisa Bahan action (PR-16, PR-17; PLAN rank 25): one submit for what is left of an issued request. Per material: back to the pharmacist in a
// condition, discarded in the room (one reason for all of those), or not yet; everything chosen is recorded, or nothing (settleLeftovers). It refuses
// a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key (rotated after a known answer: n; kept after an
// unknown outcome and after a refusal before the database call) and lets the database decide authority, quantities and batches.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { refusedFields, str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { type SettleLine, settleLeftovers } from "../../../../modules/inventory/materials/leftovers";
import { QTY_HINT, qtyField } from "../../../../modules/import/sheet";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { known } from "../../kasir/retry";
import { CONDITION_LABEL } from "./labels";

// n counts the known answers (a new idempotency key), saved the entries stored (a cleared form): a refusal keeps what was filled in.
export type LeftoverFormState = { error?: string; fields?: Record<string, string>; ok?: string; n?: number; saved?: number };

const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mencatat sisa bahan.",
  ERR_NOT_FOUND: "Permintaan bahan ini tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Sisa bahan ini sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_STOCK_UNFIT: "Batch ini sedang menunggu persetujuan untuk dibuang, jadi tidak perlu dicatat lagi. Muat ulang halaman.",
  ERR_STOCK_INSUFFICIENT: "Jumlah melebihi sisa yang tercatat. Periksa jumlah dan batch.",
};
const REASON: Record<string, string> = {
  not_ready: "Bahan ini masih untuk tindakan. Simpan hasil tindakan dulu, baru catat sisanya.",
  part_vial: "Jumlah itu hanya sebagian isi vial, artinya vial sudah dibuka. Pilih Sudah dibuka, atau buang di ruang.",
  not_sealed: "Vial utuh di ruang tidak sebanyak itu. Kurangi jumlahnya, atau pilih batch lain. Untuk vial yang sudah dibuka, pilih Sudah dibuka.",
  gone: "Sebagian sisa ini sudah tidak ada di ruang: sudah dibuang apoteker atau dikoreksi saat hitung stok. Muat ulang halaman.",
};
const next = (p: LeftoverFormState, s: LeftoverFormState): LeftoverFormState => ({ saved: p.saved, ...s, n: (p.n ?? 0) + 1 });
const stay = (p: LeftoverFormState, s: LeftoverFormState): LeftoverFormState => ({ saved: p.saved, ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("ruang/sisa", e, "Catatan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.");
};

export async function leftoverAction(p: LeftoverFormState, f: FormData): Promise<LeftoverFormState> {
  const request = str(f, "request");
  const reason = str(f, "reason");
  if (!UUID.test(request)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const lines: SettleLine[] = [];
  const wrong: Record<string, string> = {};
  for (const [k, to] of f.entries()) {
    const item = /^t:([0-9a-f-]{36})$/i.exec(k)?.[1];
    if (!item || to === "later") continue; // not yet: this material stays as it is
    const condition = str(f, `c:${item}`);
    if (to !== "return" && to !== "waste") return stay(p, { error: COPY.ERR_INVALID_INPUT });
    if (to === "return" && !Object.hasOwn(CONDITION_LABEL, condition)) return stay(p, { error: "Pilih kondisi setiap bahan yang dikembalikan." });
    const quantity = qtyField(str(f, `q:${item}`));
    if (!QTY.test(quantity) && quantity !== "") wrong[`q:${item}`] = `Jumlah sisa belum benar. ${QTY_HINT}`;
    else if (Number(quantity) === 0) wrong[`q:${item}`] = "Isi jumlahnya, atau pilih Belum untuk bahan ini.";
    const batch = str(f, `b:${item}`);
    lines.push({ itemId: item, quantity, batchId: UUID.test(batch) ? batch : null, to: to === "waste" ? "waste" : (condition as keyof typeof CONDITION_LABEL) });
  }
  if (lines.length === 0) return stay(p, { error: "Pilih Kembalikan atau Buang untuk paling sedikit satu bahan." });
  const refused = refusedFields(wrong);
  if (refused) return stay(p, refused);
  const waste = lines.some((l) => l.to === "waste");
  const back = lines.some((l) => l.to !== "waste");
  if (waste && (reason.length < 3 || reason.length > 500)) return stay(p, { error: "Tulis alasan dibuang (minimal 3 huruf)." });
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => settleLeftovers(db, key, request, { reason, lines }));
  } catch (e) {
    if (!known(e)) return stay(p, { error: message(e) });
    return next(p, { error: lines.length > 1 ? `${message(e)} Semua isian ini belum dicatat.` : message(e) }); // one refused line holds back the others
  }
  revalidatePath("/ruang", "layout");
  return next(p, { saved: (p.saved ?? 0) + 1, ok: !waste ? "Sisa bahan dikirim ke apoteker." : !back ? "Sisa bahan dicatat dibuang." : "Sisa bahan dicatat: sebagian dikirim ke apoteker, sebagian dibuang." });
}
