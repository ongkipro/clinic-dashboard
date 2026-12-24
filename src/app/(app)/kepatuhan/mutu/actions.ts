"use server";
// Mutu Layanan (migration 0397): one result of one indicator. Refuses a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key
// (rotated after an answer: n) and lets the database decide authority.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type Indicator, recordQuality } from "../../../../modules/safety/quality";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";
import { NAME } from "./labels";

export type QualityState = { error?: string; ok?: string; n?: number; fields?: Record<string, string> };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Penanggung Jawab Klinik dan Manajer yang mengisi hasil di cabangnya.",
  ERR_NOT_FOUND: "Cabang tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Hasil ini baru saja diisi orang lain. Muat ulang halaman dan lihat angkanya dulu.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka, sedang ditangguhkan, atau sudah berhenti. Hubungi Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const REASON: Record<string, [field: string, text: string]> = {
  observed: ["observed", "Tulis angka paling sedikit 1."],
  met: ["met", "Angka yang sesuai tidak boleh lebih dari yang diamati."],
  respondents: ["respondents", "Tulis jumlah pasien yang mengisi, paling sedikit 1."],
  answers: ["observed", "Setiap pasien menjawab 1 sampai 9 pertanyaan. Periksa jumlah pasien dan jumlah jawaban."],
  score: ["met", "Setiap jawaban bernilai 1 sampai 4, jadi jumlah nilainya antara 1 dan 4 kali jumlah jawaban."],
  period: ["", "Periode ini belum dimulai. Muat ulang halaman."],
};
const next = (p: QualityState, s: QualityState): QualityState => ({ ...s, n: (p.n ?? 0) + 1 });
// A refusal before the database and an unknown outcome keep n, so the same key is sent again (HYG-AUDIT-95).
const stay = (p: QualityState, error: string, field?: string): QualityState => ({ error, n: p.n ?? 0, ...(field ? { fields: { [field]: error } } : {}) });
const because = (r: string) => { const [f, error] = REASON[r]; return { error, ...(f ? { fields: { [f]: error } } : {}) }; };
const refusal = (e: unknown): QualityState => {
  if (e instanceof GoLiveBlockedError) return { error: "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu." };
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    return e.code === "ERR_INVALID_INPUT" && REASON[r] ? because(r) : { error: COPY[e.code] ?? COPY.ERR_FORBIDDEN };
  }
  return { error: unsure("kepatuhan/mutu", e) };
};
const whole = (s: string) => (/^\d{1,6}$/.test(s) ? Number(s) : null);

export async function recordAction(p: QualityState, f: FormData): Promise<QualityState> {
  const [key, branch, indicator, period] = ["key", "branch", "indicator", "period"].map((k) => str(f, k));
  if (!UUID.test(key) || !UUID.test(branch) || !Object.hasOwn(NAME, indicator) || !/^\d{4}-\d{2}-01$/.test(period)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const survey = indicator === "satisfaction";
  const [observed, met, respondents, seen] = ["observed", "met", "respondents", "seen"].map((k) => whole(str(f, k)));
  if (survey && !respondents) return stay(p, REASON.respondents[1], "respondents");
  if (!observed) return stay(p, REASON.observed[1], "observed");
  if (met === null) return stay(p, "Tulis angka, boleh 0.", "met");
  if (survey && (observed < respondents! || observed > respondents! * 9)) return stay(p, REASON.answers[1], "observed");
  if (survey ? met < observed || met > observed * 4 : met > observed) return stay(p, REASON[survey ? "score" : "met"][1], "met");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) =>
      recordQuality(db, key, branch, { indicator: indicator as Indicator, period, observed, met, seen: seen ?? 0, ...(survey ? { respondents: respondents! } : {}) }));
  } catch (e) {
    return { ...refusal(e), n: nAfter(p, e) };
  }
  revalidatePath("/kepatuhan/mutu");
  return next(p, { ok: `Hasil ${NAME[indicator as Indicator].toLowerCase()} disimpan.` });
}
