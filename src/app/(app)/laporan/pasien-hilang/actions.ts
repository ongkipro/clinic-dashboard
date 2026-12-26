"use server";
// Buat Tindak Lanjut for the ticked patients (PF-6, 0535). The rendered context first, then the form's key; the database leaves out who may not be called and says why.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { LOST_MAX, type Made, makeLostFollowups } from "../../../../modules/reporting/lost";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";
import { PATH, WHY } from "./labels";

export type LostState = { error?: string; ok?: string; n?: number };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Tindak lanjut ini dibuat oleh Owner, Manajer, atau CS Pusat.",
  ERR_NOT_FOUND: "Ada pasien yang tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Centang pasiennya lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const stay = (p: LostState, error: string): LostState => ({ error, n: p.n ?? 0 });
const sentence = (m: Made, toBc: boolean) => {
  const to = !toBc ? "untuk CS" : m.to_bc === m.made ? "untuk BC pendamping" : `${m.to_bc} untuk BC pendamping, ${m.made - m.to_bc} untuk CS karena belum ada BC-nya`;
  const left = m.left.slice(0, 5).map((x) => `${x.name} (${WHY[x.why].toLowerCase()})`).join(", ") + (m.left.length > 5 ? `, dan ${m.left.length - 5} lainnya` : "");
  return `${m.made > 0 ? `${m.made} tindak lanjut dibuat, ${to}.` : "Tidak ada tindak lanjut baru."}${m.left.length ? ` Tidak dibuat: ${left}.` : ""}`;
};

export async function makeFollowups(p: LostState, f: FormData): Promise<LostState> {
  const key = str(f, "key"), who = str(f, "who"), ids = f.getAll("patient").map(String);
  if (!UUID.test(key)) return { error: "Muat ulang halaman, lalu coba lagi.", n: (p.n ?? 0) + 1 };
  if (ids.length === 0) return stay(p, "Centang paling sedikit satu pasien.");
  if (ids.length > LOST_MAX || !ids.every((x) => UUID.test(x)) || !["cs", "bc"].includes(who)) return stay(p, COPY.ERR_INVALID_INPUT);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  let made: Made;
  try {
    made = (await withTenantContext(await appPool(), rc.active.context, (db) => makeLostFollowups(db, key, ids, who === "bc"))).result;
  } catch (e) {
    const error = e instanceof GoLiveBlockedError ? "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu."
      : e instanceof CommandError ? COPY[e.code] ?? COPY.ERR_FORBIDDEN : unsure("pasien hilang", e);
    return { error, n: nAfter(p, e) };
  }
  revalidatePath(PATH);
  return { ok: sentence(made, who === "bc"), n: (p.n ?? 0) + 1 };
}
