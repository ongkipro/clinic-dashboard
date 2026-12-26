"use server";
// Datang and Pulang (PF-1, 0480): the clock is the server's, the place is the code on the screen of the branch. A wrong code is an answer (its row in the audit
// log stays), so the next one gets a new key; a refusal before the database and an unknown outcome keep the key (HYG-AUDIT-95).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { type Mark, markAttendance } from "../../../../modules/attendance/attendance";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { time, ZONE } from "../../jadwal/labels";
import { nAfter } from "../../kasir/retry";

export type MarkState = { error?: string; ok?: string; n?: number; fields?: Record<string, string> };
const WRONG_CODE = "Kode ini tidak berlaku. Ketik kode yang sekarang tampil di layar cabang.";
const COPY: Record<string, string> = { ERR_TENANT_SUSPENDED: CLINIC_CLOSED, ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE, ERR_FORBIDDEN: "Akun Anda tidak bisa mencatat kehadiran di klinik ini." };
const REASON: Record<string, string> = {
  attendance_in: "Anda sudah tercatat datang. Tekan Pulang saat selesai.",
  attendance_just_now: "Baru saja tercatat. Muat ulang halaman untuk melihatnya.",
  attendance_not_in: "Belum ada Datang yang tercatat di cabang ini. Tekan Datang dulu, atau minta manajer mengoreksi.",
};
const code = (error: string, n: number): MarkState => ({ error, fields: { code: error }, n });

export async function markAction(p: MarkState, f: FormData): Promise<MarkState> {
  const [key, kind, typed] = [str(f, "key"), str(f, "kind"), str(f, "code").replace(/\s/g, "")];
  const n = p.n ?? 0;
  if (!UUID.test(key) || kind !== "in" && kind !== "out") return { error: "Muat ulang halaman, lalu coba lagi.", n: n + 1 };
  if (!/^\d{6}$/.test(typed)) return code("Isi 6 angka yang tampil di layar cabang.", n);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n };
  let m: Mark;
  try {
    m = await withTenantContext(await appPool(), rc.active.context, (db) => markAttendance(db, key, kind, typed));
  } catch (e) {
    const error = e instanceof CommandError ? REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? "Kehadiran belum tercatat. Muat ulang halaman, lalu coba lagi." : unsure("kehadiran saya", e);
    return { error, n: nAfter(p, e) };
  }
  if (!m.ok) return m.reason === "attendance_codes" ? { error: "Terlalu banyak kode salah. Coba lagi 10 menit lagi, atau minta manajer mencatatnya.", n: n + 1 } : code(WRONG_CODE, n + 1);
  revalidatePath("/", "layout"); // the page, the reminder above every page, and the figures of a manager who presses here too
  return { ok: `${m.kind === "in" ? "Datang" : "Pulang"} tercatat pukul ${time(m.at, m.timezone)} ${ZONE[m.timezone] ?? ""} di ${m.branch}.`, n: n + 1 };
}
