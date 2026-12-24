"use server";
// Batalkan Penggabungan (P19, rulebook 33): "Hitung" computes what the undo would do with the officer's answers; "Batalkan" does it. An undo
// goes through only for the result the officer has seen: other answers since then are computed and shown first. Authority and every amount
// are the database's (patient_unmerge_view, patient_unmerge_money).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { MergeError, mergeView, type MergeView, unmergeWithMoney } from "../../../../../../modules/patients/merge/merge";
import { GoLiveBlockedError } from "../../../../../../modules/vendor/profile/profile";
import { nAfter } from "../../../../kasir/retry";
import { checkReason } from "../../model";
import { type Answers, answersOf, choicesOf, outcomeText, rowKey, seenOf, unanswered } from "./model";

export type UndoState = { error?: string; ok?: string; n?: number; reason?: string; answers?: Answers; outcome?: MergeView["outcome"]; seen?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Perekam Medis yang dapat membatalkan penggabungan.",
  ERR_NOT_FOUND: "Penggabungan tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Daftar kunjungan sudah berubah. Periksa setiap baris lagi, lalu hitung ulang.",
  ERR_VERSION_CONFLICT: "Penggabungan ini sudah dibatalkan. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mengoreksi rekam data.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const MONEY_CHANGED = "Uang pasien berubah sejak halaman ini dibuka. Daftarnya sudah diperbarui: periksa lagi, lalu hitung ulang.";
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const message = (e: unknown) => {
  if (e instanceof MergeError && e.reason === "money_changed") return MONEY_CHANGED;
  if (e instanceof MergeError && e.reason === "shortage_waiting") return "Kekurangan dari pemisahan sebelumnya masih menunggu keputusan Owner. Minta Owner memutuskannya dulu, lalu hitung ulang.";
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("gabung/batal: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};

export async function undoAction(prev: UndoState, f: FormData): Promise<UndoState> {
  const n = (prev.n ?? 0) + 1;
  const answers = answersOf(f);
  const reason = str(f, "reason");
  const kept: UndoState = { n, reason, answers, outcome: prev.outcome, seen: prev.seen };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { ...kept, error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { ...kept, error: STALE_CONTEXT };
  const id = str(f, "merge");
  if (!UUID.test(id)) return { ...kept, error: COPY.ERR_NOT_FOUND };
  const open = unanswered(answers);
  if (open) return { ...kept, error: `Masih ada ${open} baris yang belum dijawab. Pilih siapa yang datang atau membayar.` };
  const go = str(f, "do") === "batal";
  if (go) {
    const chk = checkReason(reason);
    if (!chk.ok) return { ...kept, error: chk.error };
  }
  const key = str(f, "key");
  if (!UUID.test(key)) return { ...kept, error: COPY.ERR_NOT_FOUND };
  const choices = choicesOf(answers);
  const seen = seenOf(answers);
  const ctx = rc.active.context;
  try {
    if (!go || str(f, "seen") !== seen) {
      const v = await withTenantContext(await appPool(), ctx, (db) => mergeView(db, id, choices));
      if (!v.outcome) return { ...kept, error: COPY.ERR_VERSION_CONFLICT };
      revalidatePath(`/pasien/gabung/batal/${id}`); // the rows beside the result are the ones it was computed from
      if (v.rows!.some((r) => r.asked && !(rowKey(r) in answers))) return { n, reason, answers, error: MONEY_CHANGED };
      const text = `Hasilnya sudah dihitung. ${outcomeText(v.outcome, v.survivor.name, v.merged.name)}`;
      return { ...kept, outcome: v.outcome, seen, ok: go ? `${text} Bila sudah benar, tekan Batalkan Penggabungan sekali lagi.` : text };
    }
    await withTenantContext(await appPool(), ctx, (db) => unmergeWithMoney(db, key, id, reason, choices, str(f, "stamp")));
  } catch (e) {
    if (e instanceof MergeError && (e.reason === "money_changed" || e.reason === "choices")) {
      revalidatePath(`/pasien/gabung/batal/${id}`);
      return { n, reason, answers, error: message(e) };
    }
    return { ...kept, n: nAfter(prev, e), error: message(e) }; // an unknown outcome keeps the key: the retry is answered, not done again
  }
  revalidatePath("/pasien/gabung", "layout");
  redirect(`/pasien/gabung/batal/${id}?ok=1`);
}
