"use server";
// Salinan Rekam Medis action (CLINICAL-39): a doctor, or after 48 hours the facility head, confirms that the copy is of the right patient and
// complete. The database decides role, branch, time and which copy is the newest.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { approveCopyTask } from "../../../modules/privacy/copy-tasks";
import { nAfter } from "../kasir/retry";

export type CopyState = { error?: string; n?: number };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya dokter cabang ini yang dapat memeriksa salinan.",
  ERR_NOT_FOUND: "Permintaan salinan ini tidak ditemukan di cabang Anda.",
  ERR_VERSION_CONFLICT: "Permintaan salinan ini sudah berubah. Muat ulang halaman.",
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  already_approved: "Salinan ini sudah diperiksa.",
  copy_changed: "Ada salinan yang lebih baru. Muat ulang halaman, lalu periksa yang terbaru.",
  copy_outdated: "Ada rekam medis yang ditandatangani atau diperbaiki setelah salinan ini dibuat. Buat salinan baru dulu.",
  copy_not_opened: "Buka salinannya dulu, lalu cocokkan pasien dan isinya.",
  closed: "Permintaan ini sudah ditutup. Muat ulang halaman.",
  doctor_first: "Dokter punya waktu 48 jam lebih dulu. Setelah itu Penanggung Jawab Klinik dapat memeriksanya.",
};

export async function approveCopyAction(p: CopyState, f: FormData): Promise<CopyState> {
  const s = (k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string) : "");
  const [key, task, copy] = [s("key"), s("task"), s("copy")];
  if (!UUID.test(key)) return { error: "Tekan tombolnya sekali lagi.", n: (p.n ?? 0) + 1 };
  if (![task, copy].every((x) => UUID.test(x))) return { error: COPY.ERR_NOT_FOUND, n: p.n ?? 0 };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n: p.n ?? 0 };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n: p.n ?? 0 };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => approveCopyTask(db, key, task, copy));
  } catch (e) {
    if (e instanceof CommandError) return { error: COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, n: nAfter(p, e) };
    return { error: unsure("salinan approve", e, "Belum pasti tersimpan. Tekan lagi untuk memastikan."), n: p.n ?? 0 };
  }
  revalidatePath("/salinan-rekam-medis");
  redirect("/salinan-rekam-medis?ok=1");
}
