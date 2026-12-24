"use server";
// Gabung Data Ganda actions (PR-85, T-042; HYG-NAV-2): search (POST body only) and merge with a reason; the undo has its own page (batal/[id]). Each
// refuses a form rendered in another context first (HYG-009 B2-1); patient_merge decides authority (records officer)
// and validity; every write carries the form's per-mount idempotency key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { mergeCheck, mergePatients } from "../../../../modules/patients/merge/merge";
import { type Row, searchPatients } from "../../../../modules/patients/search/search";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { checkMerge, mergeStop, pairToMerge } from "./model";

export type FindState = { error?: string; rows?: Row[]; q?: string; n?: number };
export type MergeState = { error?: string; ok?: string; n?: number; survivor?: string; reason?: string; packages?: string }; // what was chosen and typed, after a refusal; packages: the data whose running packages wait for a look
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Perekam Medis yang dapat menggabungkan data pasien.",
  ERR_NOT_FOUND: "Pasien atau penggabungan tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali pilihan pasien dan alasan.",
  ERR_VERSION_CONFLICT: "Data sudah berubah (pasien sudah digabung atau penggabungan sudah dibatalkan). Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mengoreksi rekam data.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  ERR_RATE_LIMITED: "Terlalu banyak pencarian. Coba lagi sebentar.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("gabung: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};
async function ctxOr(f: FormData) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  return { ctx: rc.active.context };
}

// Never logs or echoes the query into a URL.
export async function findAction(prev: FindState, f: FormData): Promise<FindState> {
  const n = (prev.n ?? 0) + 1;
  const c = await ctxOr(f);
  if ("error" in c) return { error: c.error, n };
  const q = str(f, "q");
  if (q.length < 2) return { error: "Ketik minimal 2 huruf nama, No. RM atau nomor HP.", q, n };
  try {
    const page = await withTenantContext(await appPool(), c.ctx, (db) => searchPatients(db, q));
    return page.ok ? { rows: page.rows, q, n } : { error: COPY.ERR_RATE_LIMITED, q, n };
  } catch (e) {
    return { error: message(e), q, n };
  }
}

export async function mergeAction(prev: MergeState, f: FormData): Promise<MergeState> {
  const n = (prev.n ?? 0) + 1;
  const kept = { survivor: str(f, "survivor"), reason: str(f, "reason"), n };
  const c = await ctxOr(f);
  if ("error" in c) return { error: c.error, ...kept };
  const input = pairToMerge(str(f, "pair_a"), str(f, "pair_b"), str(f, "survivor"), str(f, "reason"));
  if (!input) return { error: "Pilih data yang dipertahankan.", ...kept };
  const chk = checkMerge(input);
  if (!chk.ok) return { error: chk.error, ...kept };
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_VERSION_CONFLICT, ...kept };
  try {
    // P19: a balance or an open bill stops the merge with its reason; a running package asks for one more look.
    const stop = await withTenantContext(await appPool(), c.ctx, async (db) => {
      const s = mergeStop(await mergeCheck(db, input.survivor, input.merged), str(f, "packages_seen") === input.merged);
      if (!s) await mergePatients(db, key, input.survivor, input.merged, input.reason);
      return s;
    });
    if (stop) return { error: stop.error, ...(stop.packages ? { packages: input.merged } : {}), ...kept };
  } catch (e) {
    return { error: message(e), ...kept };
  }
  // The merge form unmounts once the side is merged, so an in-form notice could never show: redirect (outside the catch, after commit)
  // to the pair with a fixed notice code the page maps (as /kampanye, /pesan).
  revalidatePath("/pasien/gabung");
  redirect(`/pasien/gabung?${new URLSearchParams({ a: input.survivor, b: input.merged, ok: "merged" })}`);
}
