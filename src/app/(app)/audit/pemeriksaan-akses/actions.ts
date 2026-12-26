"use server";
// "Sudah diperiksa" (ACCESS-01): the facility head notes that the month's sample was looked at. It refuses a form rendered in another context
// first (HYG-009 B2-1), carries the form's idempotency key (new after a known answer, kept after an unknown outcome) and gives the typed note back.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { isMonth, recordAccessCheck } from "../../../../modules/audit/access-check";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { nAfter } from "../../kasir/retry";
import { logFailure } from "../../../../lib/log";

export type CheckState = { error?: string; ok?: string; n?: number; note?: string };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Penanggung Jawab Klinik cabang ini yang mencatat pemeriksaan.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_INVALID_INPUT: "Bulan ini belum selesai atau sudah terlalu lama. Muat ulang halaman lalu pilih bulan lain.",
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};

export async function checkAction(p: CheckState, f: FormData): Promise<CheckState> {
  const note = str(f, "note");
  const month = str(f, "month");
  const key = str(f, "key");
  const stay = (error: string): CheckState => ({ error, note, n: p.n });
  if (!UUID.test(key) || !isMonth(month)) return { error: "Halaman ini tidak lengkap. Muat ulang lalu coba lagi.", note, n: (p.n ?? 0) + 1 };
  if (note.length > 500) return stay("Catatan paling panjang 500 huruf.");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => recordAccessCheck(db, key, { month, note }));
  } catch (e) {
    if (!(e instanceof CommandError)) logFailure("audit: access check failed", e);
    return { error: e instanceof CommandError ? COPY[e.code] ?? COPY.ERR_FORBIDDEN : "Pemeriksaan belum pasti tersimpan. Coba simpan lagi.", note, n: nAfter(p, e) };
  }
  revalidatePath("/audit/pemeriksaan-akses");
  return { ok: "Pemeriksaan bulan ini sudah dicatat.", n: (p.n ?? 0) + 1 };
}
