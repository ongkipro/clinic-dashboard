// One write of the pages Pelimpahan Tindakan and Surat Kompetensi and of the device line in Ruang Tindakan (0231): the rendered context is checked first
// (HYG-009 B2-1), the form's key is kept until an answer is known (HYG-AUDIT-95), and the database decides authority.
import "server-only";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolClient } from "pg";
import { withTenantContext } from "../../../db/rls/context";
import type { StepUp } from "../../../auth/server";
import { CommandError } from "../../../lib/command";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { nAfter } from "../kasir/retry";

export type PaperState = { error?: string; ok?: string; n?: number };
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
export const stay = (p: PaperState, error: string): PaperState => ({ error, n: p.n ?? 0 });

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat menyimpan perubahan ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};

/** `proof`: the second factor of a signature, asked only after the session and the rendered context hold, because a code works once. */
export async function runPaper(p: PaperState, f: FormData, ok: string, o: { path: string; reasons?: Record<string, string>; proof?: () => Promise<StepUp | null> }, fn: (db: PoolClient, key: string, branch: string, proof: StepUp) => Promise<unknown>): Promise<PaperState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT, n: (p.n ?? 0) + 1 };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  const proof = o.proof ? await o.proof() : null;
  if (o.proof && !proof) return stay(p, o.reasons?.step_up_required ?? COPY.ERR_FORBIDDEN);
  try {
    const c = rc.active.context;
    await withTenantContext(await appPool(), c, (db) => fn(db, key, c.activeBranchId ?? "", proof!));
  } catch (e) {
    let error: string;
    if (e instanceof GoLiveBlockedError) error = "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
    else if (e instanceof CommandError) error = o.reasons?.[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
    else error = unsure(`papers ${o.path}`, e);
    return { error, n: nAfter(p, e) };
  }
  revalidatePath(o.path, o.path.includes("[") ? "page" : undefined);
  return { ok, n: (p.n ?? 0) + 1 };
}
