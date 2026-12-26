"use server";
// Permintaan Barang (GF-3, 0496): ask, refuse, take back. It is filled by Kirim Transfer and Buat PO (pembelian/actions.ts), which link their document.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { QTY_HINT, qtyField } from "../../../../modules/import/sheet";
import { askGoods, closeRequest } from "../../../../modules/inventory/requests";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { known } from "../../kasir/retry";

export type AskState = { fields?: Record<string, string>; error?: string; ok?: string; n?: number };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan ini di Permintaan Barang.", ERR_NOT_FOUND: "Permintaan tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Permintaan sudah berubah. Muat ulang halaman.", ERR_INVALID_INPUT: "Periksa kembali isian.", ERR_TENANT_SUSPENDED: CLINIC_CLOSED, ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, string> = {
  asked_already: "Salah satu barang ini sudah diminta ke tempat yang sama dan belum selesai. Lihat di daftar permintaan.",
  request_answered: "Permintaan ini sudah dijawab. Muat ulang halaman.",
  needed_by: "Tanggal perlu paling cepat hari ini dan paling lama 180 hari lagi.",
  note: "Tulis catatan 3 sampai 300 huruf, atau kosongkan.", reason: "Tulis alasannya, 3 sampai 300 huruf.",
};
const next = (p: AskState, s: AskState): AskState => ({ ...s, n: (p.n ?? 0) + 1 });
const stay = (p: AskState, s: AskState): AskState => ({ ...s, n: p.n ?? 0 });
async function run(p: AskState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<unknown>): Promise<AskState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    const error = e instanceof CommandError ? REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN : unsure("stok/permintaan", e);
    return known(e) ? next(p, { error }) : { ...p, error, ok: undefined, n: p.n ?? 0 };
  }
  revalidatePath("/stok", "layout");
  return next(p, { ok });
}

/** Lines arrive as q:<item id>; `to`: a branch, or "pembelian". */
export async function askAction(p: AskState, f: FormData): Promise<AskState> {
  const to = str(f, "to"), by = str(f, "needed_by"), note = str(f, "note");
  const lines: { itemId: string; quantity: string }[] = [], wrong: Record<string, string> = {};
  for (const [k, v] of f.entries()) {
    if (!k.startsWith("q:") || typeof v !== "string") continue;
    const q = qtyField(v);
    if (!UUID.test(k.slice(2)) || !/^\d{1,7}(\.\d{1,4})?$/.test(q) || Number(q) <= 0) wrong[k] = `Jumlah harus lebih dari 0. ${QTY_HINT}`;
    lines.push({ itemId: k.slice(2), quantity: q });
  }
  if (Object.keys(wrong).length > 0) return stay(p, { error: "Permintaan belum dikirim. Perbaiki jumlah yang ditandai.", fields: wrong });
  if (lines.length === 0) return stay(p, { error: "Pilih minimal satu barang." });
  if (lines.length > 20) return stay(p, { error: "Paling banyak 20 barang dalam satu permintaan." });
  if (to !== "pembelian" && !UUID.test(to)) return stay(p, { error: "Pilih diminta ke mana." });
  if (by && !/^\d{4}-\d{2}-\d{2}$/.test(by)) return stay(p, { error: REASON.needed_by });
  if (note && (note.length < 3 || note.length > 300)) return stay(p, { error: REASON.note });
  const s = await run(p, f, "Permintaan dikirim.", (db, key) => askGoods(db, key, { toBranchId: to === "pembelian" ? null : to, neededBy: by || null, note: note || null, lines }));
  if (s.ok) redirect("/stok/permintaan?ok=diminta", "replace");
  return s;
}
export async function closeAction(p: AskState, f: FormData): Promise<AskState> {
  const id = str(f, "request"), reason = str(f, "reason"), refuse = str(f, "outcome") === "refused";
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (refuse && (reason.length < 3 || reason.length > 300)) return stay(p, { error: REASON.reason });
  return run(p, f, refuse ? "Permintaan ditolak. Peminta diberi tahu." : "Permintaan dibatalkan.", (db, key) => closeRequest(db, key, id, refuse ? "refused" : "cancelled", refuse ? reason : null));
}
