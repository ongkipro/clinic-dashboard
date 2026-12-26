"use server";
// Otomasi actions (UX-55; T-097): Simpan / Kembalikan ke default for SET-19 and SET-18 (owner, Admin Pusat — the settings writer and its
// own approval rules), Ajukan / Tarik Usulan for marketing's SET-19 draft, Setujui / Tolak for owner and Admin Pusat. Each refuses a form
// rendered in another context first (HYG-009 B2-1); the database decides authority (DEC-109).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { known } from "../kasir/retry";
import { CommandError } from "../../../lib/command";
import { keep, str, UUID, wholeOf } from "../../../lib/form";
import { CLINIC_CLOSED } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { cancelScenarioDraft, decideScenarioDraft, proposeScenarioDraft } from "../../../modules/crm/automation/automation";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { changeSetting, SettingBoundsError } from "../../../modules/settings/settings";
import { SCENARIO_LABEL } from "./labels";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";

export type OtomasiState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const KEYS = ["pengingat", "aftercare", "kepuasan", "rencana", "belum_jadwal", "isi_ulang"] as const;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Usulan tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Usulan sudah diputuskan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: "Sudah ada usulan yang menunggu keputusan.",
};
const next = (p: OtomasiState, s: OtomasiState): OtomasiState => ({ ...s, n: (p.n ?? 0) + 1 });
const message = (e: unknown) => {
  if (e instanceof SettingBoundsError) return e.message;
  if (e instanceof GoLiveBlockedError) return "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("otomasi", e);
};
// What was typed, given back with a refusal so the remounted form does not lose it.
// go: a fixed /otomasi?ok=<code> for a form that unmounts on success (the draft decision): the page shows the notice from the code, as
// lead/actions.ts:66-68. The redirect runs only after the command committed and outside the catch (Next's redirect signal is a throw).
async function run(p: OtomasiState, f: FormData, fn: (db: Db) => Promise<unknown>, ok: string, go?: "disetujui" | "ditolak" | "ditarik"): Promise<OtomasiState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, values: keep(f), n: p.n ?? 0 }; // before the database: the key may be the one of an unknown outcome
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, values: keep(f), n: p.n ?? 0 };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db));
  } catch (e) {
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-22, as lead/actions.ts).
    if (!known(e) && !(e instanceof SettingBoundsError)) return { error: message(e), values: keep(f), n: p.n ?? 0 };
    return next(p, { error: message(e), values: keep(f) });
  }
  revalidatePath("/otomasi");
  if (go) redirect(`/otomasi?ok=${go}`);
  return next(p, { ok });
}
// The SET-19 value from the scenario form: each offset a number of days or "off" (null), the birthday on/off, the daily cap. A text: which field is wrong.
function scenarioValue(f: FormData): Record<string, unknown> | string {
  const v: Record<string, unknown> = {};
  for (const k of KEYS) {
    if (str(f, `${k}_on`) !== "on") { v[k] = null; continue; }
    const n = wholeOf(str(f, k));
    if (str(f, k) === "" || !Number.isInteger(n) || n > 60) return `${SCENARIO_LABEL[k]}: isi 0 sampai 60 hari, atau matikan Aktif.`;
    v[k] = n;
  }
  v.ulang_tahun = str(f, "ulang_tahun") === "on";
  const cap = wholeOf(str(f, "batas_harian"));
  if (!Number.isInteger(cap) || cap < 1 || cap > 5) return "Batas pesan otomatis per pasien per hari: isi 1 sampai 5.";
  v.batas_harian = cap;
  return v;
}

export async function saveScenarioAction(p: OtomasiState, f: FormData): Promise<OtomasiState> {
  const reason = str(f, "reason");
  if (reason.length < 3) return next(p, { error: "Tulis alasan perubahan (minimal 3 huruf).", values: keep(f) });
  if (str(f, "restore") === "1") return run(p, f, (db) => changeSetting(db, { key: "SET-19", branchId: null, restore: true, reason }), "Skenario dikembalikan ke bawaan.");
  const value = scenarioValue(f);
  if (typeof value === "string") return next(p, { error: value, values: keep(f) });
  return run(p, f, (db) => changeSetting(db, { key: "SET-19", branchId: null, value: value as never, reason }), "Skenario disimpan.");
}
export async function proposeScenarioAction(p: OtomasiState, f: FormData): Promise<OtomasiState> {
  const reason = str(f, "reason");
  const key = str(f, "key");
  const stay = (error: string): OtomasiState => ({ error, values: keep(f), n: p.n ?? 0 });
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (reason.length < 3) return stay("Tulis alasan usulan (minimal 3 huruf).");
  const value = scenarioValue(f);
  if (typeof value === "string") return stay(value);
  return run(p, f, (db) => proposeScenarioDraft(db, key, value, reason), "Usulan dikirim ke Owner dan Admin Pusat.");
}
export async function decideDraftAction(p: OtomasiState, f: FormData): Promise<OtomasiState> {
  const draft = str(f, "draft");
  const approve = str(f, "approve") === "1";
  const reason = str(f, "reason");
  if (!UUID.test(draft)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (!approve && reason.length < 3) return next(p, { error: "Tulis alasan penolakan (minimal 3 huruf).", values: keep(f) });
  return run(p, f, (db) => decideScenarioDraft(db, draft, approve, reason || undefined), approve ? "Usulan disetujui." : "Usulan ditolak.",
    approve ? "disetujui" : "ditolak");
}
export async function cancelDraftAction(p: OtomasiState, f: FormData): Promise<OtomasiState> {
  const draft = str(f, "draft");
  if (!UUID.test(draft)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db) => cancelScenarioDraft(db, draft), "Usulan ditarik.", "ditarik");
}
export async function saveReminderAction(p: OtomasiState, f: FormData): Promise<OtomasiState> {
  const branch = str(f, "branch");
  const reason = str(f, "reason");
  const h1 = str(f, "h1");
  const sebelum = wholeOf(str(f, "sebelum"));
  if (!UUID.test(branch)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3) return next(p, { error: "Tulis alasan perubahan (minimal 3 huruf).", values: keep(f) });
  if (!/^[0-2][0-9]:[0-5][0-9]$/.test(h1)) return next(p, { error: "H-1 pukul: pilih jam pengingatnya.", values: keep(f) });
  if (!Number.isInteger(sebelum) || sebelum < 1 || sebelum > 12) return next(p, { error: "Hari H: isi 1 sampai 12 jam sebelum janji.", values: keep(f) });
  return run(p, f, (db) => changeSetting(db, { key: "SET-18", branchId: branch, value: { h1, sebelum } as never, reason }), "Aturan pengingat cabang disimpan.");
}
