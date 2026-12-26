"use server";
// Gabung Data Ganda actions (PR-85, T-042; HYG-NAV-2): search (POST body only) and merge with a reason; the undo has its own page (batal/[id]). Each
// refuses a form rendered in another context first (HYG-009 B2-1); patient_merge decides authority (records officer)
// and validity; every write carries the form's per-mount idempotency key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { mergeCheck, mergePatients } from "../../../../modules/patients/merge/merge";
import { type Row, searchPatients } from "../../../../modules/patients/search/search";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { getPatient } from "../../../../modules/patients/patients";
import { apart, checkMerge, differ, mergeStop, pairToMerge } from "./model";
import { nAfter } from "../../kasir/retry";

export type FindState = { error?: string; rows?: Row[]; q?: string; n?: number };
export type MergeState = { error?: string; ok?: string; n?: number; survivor?: string; reason?: string; look?: { of: string; packages: boolean } }; // what was chosen and typed, after a refusal; look: the data to be folded away that waits for a second look
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Perekam Medis yang dapat menggabungkan data pasien.",
  ERR_NOT_FOUND: "Pasien atau penggabungan tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa lagi pilihan pasien dan alasannya.",
  ERR_VERSION_CONFLICT: "Data sudah berubah: pasien sudah digabung, atau penggabungannya sudah dibatalkan. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_RATE_LIMITED: "Terlalu banyak pencarian. Coba lagi sebentar.",
};
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("gabung", e);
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
  // A refusal before the database call keeps n, so the form keeps its key: unused, or the one to keep after an unknown outcome (HYG-AUDIT-95). Only a malformed key rotates.
  const kept = { survivor: str(f, "survivor"), reason: str(f, "reason"), n: prev.n ?? 0 };
  const c = await ctxOr(f);
  if ("error" in c) return { error: c.error, ...kept };
  const input = pairToMerge(str(f, "pair_a"), str(f, "pair_b"), str(f, "survivor"), str(f, "reason"));
  if (!input) return { error: "Pilih data yang dipertahankan.", ...kept };
  const chk = checkMerge(input);
  if (!chk.ok) return { error: chk.error, ...kept };
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_VERSION_CONFLICT, ...kept, n: kept.n + 1 };
  try {
    // P19: a balance or an open bill stops the merge with its reason; a running package, or another birth date and another number, asks for one more look.
    const stop = await withTenantContext(await appPool(), c.ctx, async (db) => {
      const [keep, fold] = [await getPatient(db, input.survivor), await getPatient(db, input.merged)];
      const s = mergeStop({ ...(await mergeCheck(db, input.survivor, input.merged)), apart: !!keep && !!fold && apart(differ(keep, fold)) }, str(f, "seen") === input.merged);
      if (!s) await mergePatients(db, key, input.survivor, input.merged, input.reason);
      return s;
    });
    if (stop) return { error: stop.error, ...(stop.look ? { look: { of: input.merged, packages: stop.look !== "people" } } : {}), ...kept };
  } catch (e) {
    return { error: message(e), ...kept, n: nAfter(prev, e) };
  }
  // The merge form unmounts once the side is merged, so an in-form notice could never show: redirect (outside the catch, after commit)
  // to the pair with a fixed notice code the page maps (as /kampanye, /pesan).
  revalidatePath("/pasien/gabung");
  redirect(`/pasien/gabung?${new URLSearchParams({ a: input.survivor, b: input.merged, ok: "merged" })}`);
}
