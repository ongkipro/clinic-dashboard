"use server";
// Pengaturan changes (PR-38): Simpan (a new version, effective now or from a date),
// Kembalikan ke default, and withdrawing one's own draft. Runs in the request's active
// context; setting_set refuses roles, branches and values the registry does not allow.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { SETTING_BY_KEY, shown } from "../../../modules/settings/registry";
import { cancelDraft, changeSetting, keepHeld, SettingBoundsError } from "../../../modules/settings/settings";
import { boundsText, fromForm, type Value } from "../../../modules/settings/spec";
import { setTaxProfile, TaxError } from "../../../modules/tax/tax";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { plain, refusal } from "./wording";
import { unsure } from "../../../lib/unsure";

export type SaveState = { error?: string; ok?: string; values?: Record<string, string[]> };

const MESSAGES: Record<string, string> = {
  ERR_SETTING_NOT_ALLOWED: "Pengaturan ini tidak tersedia.",
  ERR_SETTING_OUT_OF_BOUNDS: "Nilai di luar batas yang diizinkan.",
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengubah pengaturan ini.",
  ERR_NOT_FOUND: "Cabang tidak ditemukan.",
  ERR_NOT_AVAILABLE: "DP belum bisa dinyalakan. Owner mengaktifkan dulu teksnya di halaman Syarat DP.", // SET-10 (0277)
  ERR_IDEMPOTENCY_CONFLICT: "Usulan untuk pengaturan ini masih menunggu persetujuan.",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JAKARTA_OFFSET = "+07:00"; // the date field is a clinic date; branch zones follow with SET-3

// Keep what the person typed so a refused value is not lost (React resets the form).
function echo(f: FormData): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, v] of f.entries()) if (typeof v === "string") (out[k] ??= []).push(v);
  return out;
}

export async function saveAction(_p: SaveState, f: FormData): Promise<SaveState> {
  const key = String(f.get("key") ?? "");
  const def = SETTING_BY_KEY.get(key);
  // A row hidden until its feature exists (DEC-138) is not saved from Pengaturan either.
  if (!def || def.kind !== "value" || def.hidden) return { error: MESSAGES.ERR_SETTING_NOT_ALLOWED };
  const branch = String(f.get("branch") ?? "");
  if (branch && !UUID.test(branch)) return { error: MESSAGES.ERR_NOT_FOUND };
  const restore = f.get("intent") === "restore";
  const reason = String(f.get("reason") ?? "").trim();
  if (reason.length < 3 || reason.length > 500) return { error: "Tulis alasan perubahan (3 sampai 500 huruf).", values: echo(f) };
  const date = restore ? "" : String(f.get("effective") ?? "");
  let effectiveFrom: Date | undefined;
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Tanggal berlaku belum benar.", values: echo(f) };
    effectiveFrom = new Date(`${date}T00:00:00${JAKARTA_OFFSET}`);
    const today = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })}T00:00:00${JAKARTA_OFFSET}`);
    if (Number.isNaN(effectiveFrom.getTime()) || effectiveFrom < today) return { error: "Tanggal berlaku tidak boleh di masa lalu.", values: echo(f) };
    if (effectiveFrom.getTime() === today.getTime()) effectiveFrom = undefined; // today = now
    else if (effectiveFrom.getTime() > Date.now() + 365 * 86400_000) return { error: "Tanggal berlaku paling lama setahun ke depan.", values: echo(f) };
  }
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: MESSAGES.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, values: echo(f) };
  // Only the shown fields are posted; keepHeld adds the held ones' value in force (DEC-145 (2), SET-41 `mundur`).
  const view = plain(shown(def));
  let r;
  let posted: Value | undefined;
  try {
    // fromForm never throws (unparseable input comes back as text the validator refuses).
    posted = restore || view.kind !== "value" ? undefined : fromForm(view.spec, (n) => (typeof f.get(n) === "string" ? (f.get(n) as string) : null), (n) => f.getAll(n).filter((x): x is string => typeof x === "string"), "v");
    r = await withTenantContext(await appPool(), rc.active.context, async (db) =>
      changeSetting(db, { key, branchId: branch || null, value: posted === undefined ? undefined : await keepHeld(db, key, branch || null, posted), restore, effectiveFrom, reason }),
    );
  } catch (e) {
    if (e instanceof SettingBoundsError) return { error: (posted !== undefined && refusal(shown(def), posted)) || e.message, values: echo(f) };
    if (e instanceof CommandError) {
      // The server validator names the bound first; if the database still refuses, name it here.
      const msg = e.code === "ERR_SETTING_OUT_OF_BOUNDS" ? `Nilai di luar batas: ${boundsText(view.kind === "value" ? view.spec : def.spec)}.` : MESSAGES[e.code];
      return { error: msg ?? "Perubahan belum tersimpan. Coba lagi.", values: echo(f) };
    }
    console.error("pengaturan: change failed", { key, error: e instanceof Error ? e.message : String(e) });
    return { error: "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.", values: echo(f) };
  }
  revalidatePath(`/pengaturan/${def.group}`);
  if (r.state === "draft") return { ok: "Usulan dikirim ke Persetujuan." };
  return { ok: restore ? "Dikembalikan ke nilai bawaan." : effectiveFrom ? "Perubahan terjadwal." : "Disimpan." };
}

export async function withdrawAction(_p: SaveState, f: FormData): Promise<SaveState> {
  const approval = String(f.get("approval") ?? "");
  const group = String(f.get("group") ?? "");
  if (!UUID.test(approval)) return { error: "Usulan tidak ditemukan." };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: MESSAGES.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => cancelDraft(db, approval));
  } catch (e) {
    if (e instanceof CommandError) return { error: "Usulan tidak ditemukan." };
    return { error: unsure("pengaturan", e) };
  }
  if (/^[a-z]+$/.test(group)) revalidatePath(`/pengaturan/${group}`);
  return { ok: "Usulan ditarik." };
}

// DEC-138 (3) / SET-39: the owner's Profil Pajak (status PKP, its effective date, NPWP) over setTaxProfile. The database
// (tax_profile_set) admits only the owner, gates PKP on approved tax advice and refuses a date before an issued
// invoice; this action only shapes the input and names each refusal. Pengaturan saves carry no step-up.
const TAX_REASON: Record<string, string> = {
  npwp_required: "Isi NPWP sebelum menjadi PKP.",
  pkp_effective_from: "Tanggal berlaku PKP harus setelah tagihan terakhir yang sudah terbit dan paling lama setahun ke depan.",
  pkp_era_has_invoices: "Status PKP tidak bisa diubah lagi: sudah ada tagihan yang terbit sejak tanggal PKP berlaku.",
  vat_on_invoices: "Untuk menjadi PKP, baca dan tanda tangani usulan aturan PPN di Kepatuhan, lalu orang kedua mengaktifkannya.",
};
const TAX_CODE: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner yang dapat mengubah profil pajak.",
  ERR_TENANT_SUSPENDED: "Profil pajak tidak dapat diubah selama layanan klinik ditangguhkan.",
  ERR_IDEMPOTENCY_CONFLICT: "Perubahan ini sudah dikirim. Muat ulang halaman untuk melihat keadaannya.",
  ERR_INVALID_INPUT: "Periksa kembali isian profil pajak.",
};
export async function taxProfileAction(_p: SaveState, f: FormData): Promise<SaveState> {
  const key = String(f.get("idem") ?? "");
  const pkp = f.get("pkp") === "1";
  const npwp = String(f.get("npwp") ?? "").replace(/\D/g, "");
  const from = pkp ? String(f.get("from") ?? "") : "";
  const address = String(f.get("tax_address") ?? "").trim();
  const reason = String(f.get("reason") ?? "").trim();
  if (!UUID.test(key)) return { error: "Muat ulang halaman lalu coba lagi.", values: echo(f) };
  if (address && (address.length < 10 || address.length > 300)) return { error: "Tulis alamat terdaftar PT, 10 sampai 300 huruf.", values: echo(f) };
  if (npwp && !/^[0-9]{15,16}$/.test(npwp)) return { error: "NPWP terdiri dari 15 atau 16 angka.", values: echo(f) };
  if (pkp && !npwp) return { error: TAX_REASON.npwp_required, values: echo(f) };
  if (pkp && !/^\d{4}-\d{2}-\d{2}$/.test(from)) return { error: "Pilih tanggal mulai berlaku PKP.", values: echo(f) };
  if (reason.length < 3 || reason.length > 500) return { error: "Tulis alasan perubahan (3 sampai 500 huruf).", values: echo(f) };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: TAX_CODE.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, values: echo(f) };
  if (rc.active.context.actingRole !== "owner") return { error: TAX_CODE.ERR_FORBIDDEN };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) =>
      setTaxProfile(db, key, { isPkp: pkp, pkpEffectiveFrom: pkp ? from : null, npwp: npwp || null, taxAddress: address || null, reason }),
    );
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return { error: "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.", values: echo(f) };
    if (e instanceof TaxError) {
      const why = (e.reason ?? "").trim();
      return { error: TAX_REASON[why] ?? TAX_CODE[e.code] ?? (e.code === "ERR_GATE_CLOSED" ? TAX_REASON.vat_on_invoices : "Profil pajak belum tersimpan. Coba lagi."), values: echo(f) };
    }
    if (e instanceof CommandError) return { error: TAX_CODE[e.code] ?? "Profil pajak belum tersimpan. Coba lagi.", values: echo(f) };
    console.error("pengaturan: tax profile failed", { error: e instanceof Error ? e.name : "unknown", code: (e as { code?: unknown } | null)?.code });
    return { error: "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.", values: echo(f) };
  }
  revalidatePath("/pengaturan/pajak");
  return { ok: "Profil pajak disimpan." };
}
