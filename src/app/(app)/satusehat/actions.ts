"use server";
// SATUSEHAT actions (UX-23; T-102 increments 3–4): Kirim Ulang, identity resolve / unresolvable, the reporting room, the practitioners' IHS ids (by
// hand, all in one save, or by a one-off NIK lookup — TD-31, increment 4: the NIK is sealed in the module, never echoed), the ICD-9 CM map, and the branch credentials (owner / Admin Pusat; the secret is sealed on the server
// and never shown back). Each refuses a form rendered in another context first (HYG-009 B2-1); the database decides authority and scope.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { satusehatSending } from "../../../lib/sending";
import { LookupInputError } from "../../../modules/integrations/satusehat/practitioner-lookup";
import { linkPractitioner, requestPractitionerLookup, resend, RESEND_REASONS, resolveIdentity, revokeCredentials, setCodeMap, setContextRoom, setCredentials }
  from "../../../modules/integrations/satusehat/satusehat";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";

// values: what was typed, by field name, so a refused form keeps it (never the NIK or the client secret: each action names its fields).
export type SatusehatState = { error?: string; ok?: string; n?: number; values?: Record<string, string>; fields?: Record<string, string> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IHS = /^[A-Za-z0-9-]{3,64}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat melakukan aksi ini.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah diproses. Muat ulang halaman.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const next = (p: SatusehatState, s: SatusehatState): SatusehatState => ({ ...s, n: (p.n ?? 0) + 1 });
const typed = (f: FormData, ...names: string[]) => Object.fromEntries(names.map((k) => [k, str(f, k)]));
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("satusehat: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
// go: /satusehat?ok=<code>[&cabang=<branch>] after the command committed (outside the catch); the page shows the notice from a fixed map.
async function run<R>(p: SatusehatState, f: FormData, fn: (db: Db) => Promise<R>, ok: string, values?: Record<string, string>): Promise<SatusehatState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return next(p, { error: COPY.ERR_FORBIDDEN, values });
  if (staleContext(f, rc.active.context)) return next(p, { error: STALE_CONTEXT, values });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db));
  } catch (e) {
    return next(p, { error: message(e), values });
  }
  revalidatePath("/satusehat");
  const cabang = str(f, "cabang");
  redirect(`/satusehat?ok=${ok}${UUID.test(cabang) ? `&cabang=${cabang}` : ""}`);
}

export async function resendAction(p: SatusehatState, f: FormData): Promise<SatusehatState> {
  const visit = str(f, "visit");
  const why = str(f, "reason") as (typeof RESEND_REASONS)[number];
  if (!UUID.test(visit) || !(RESEND_REASONS as readonly string[]).includes(why)) return next(p, { error: "Pilih alasan kirim ulang." });
  return run(p, f, (db) => resend(db, visit, why), "dikirim-ulang", typed(f, "reason"));
}
export async function resolveAction(p: SatusehatState, f: FormData): Promise<SatusehatState> {
  const patient = str(f, "patient");
  const mode = str(f, "mode");
  const ihs = str(f, "ihs");
  const evidence = str(f, "evidence");
  if (!UUID.test(patient) || (mode !== "resolve" && mode !== "unresolvable")) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const values = typed(f, "ihs", "evidence");
  if (mode === "resolve" && !IHS.test(ihs)) return next(p, { error: "Isi nomor IHS pasien.", values });
  if (evidence.length < 3) return next(p, { error: "Tulis dasar keputusan (minimal 3 karakter).", values });
  return run(p, f, (db) => resolveIdentity(db, patient, mode === "resolve" ? ihs : null, evidence), mode === "resolve" ? "identitas" : "tidak-terselesaikan", values);
}
export async function roomAction(p: SatusehatState, f: FormData): Promise<SatusehatState> {
  const visit = str(f, "visit");
  const room = str(f, "room");
  if (!UUID.test(visit) || !UUID.test(room)) return next(p, { error: "Pilih ruang periksa." });
  return run(p, f, (db) => setContextRoom(db, visit, room), "ruang", typed(f, "room"));
}
// One save for every practitioner of the branch: fields ihs:<staff> with the number shown before in was:<staff>. Only changed numbers are written,
// in one transaction (all or none), each with its own command key made from the form's key.
export async function practitionersAction(p: SatusehatState, f: FormData): Promise<SatusehatState> {
  const key = str(f, "key");
  const names = [...f.keys()].filter((k) => k.startsWith("ihs:"));
  const values = typed(f, ...names);
  if (!UUID.test(key) || names.some((k) => !UUID.test(k.slice(4)))) return next(p, { error: COPY.ERR_INVALID_INPUT, values });
  const changed = names.map((k) => ({ staffId: k.slice(4), ihs: values[k], was: str(f, `was:${k.slice(4)}`) })).filter((x) => x.ihs !== x.was);
  const fields = Object.fromEntries(changed.filter((x) => !IHS.test(x.ihs)).map((x) => [`ihs:${x.staffId}`,
    x.ihs ? "Nomor IHS berisi 3 sampai 64 huruf, angka atau tanda hubung." : "Nomor yang sudah tersimpan tidak bisa dikosongkan. Isi nomor penggantinya."]));
  if (Object.keys(fields).length > 0) return next(p, { error: "Belum disimpan. Perbaiki nomor yang ditandai.", fields, values });
  if (changed.length === 0) return next(p, { error: "Belum ada nomor yang diisi atau diubah.", values });
  return run(p, f, async (db) => {
    for (const x of changed) await linkPractitioner(db, `${key}:${x.staffId}`, { staffId: x.staffId, ihs: x.ihs });
  }, "nakes", values);
}
// TD-31 lookup: the NIK is read once from the form, validated and sealed by the module; on any refusal the state carries a fixed message,
// never the value. The form is remounted after every answer, so the field is empty again.
export async function lookupAction(p: SatusehatState, f: FormData): Promise<SatusehatState> {
  // Without a worker nothing would search or delete the sealed NIK, so none is taken (the page hides the form too).
  if (!satusehatSending()) return next(p, { error: "Pencarian lewat NIK belum tersedia. Isi nomor IHS dari portal SATUSEHAT." });
  const key = str(f, "key");
  const staff = str(f, "staff");
  const branch = str(f, "cabang");
  const nik = typeof f.get("nik") === "string" ? (f.get("nik") as string) : "";
  if (!UUID.test(key) || !UUID.test(staff) || !UUID.test(branch)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (!/^[0-9]{16}$/.test(nik.replace(/[\s-]/g, ""))) return next(p, { error: "NIK harus 16 angka." });
  return run(p, f, (db) => requestPractitionerLookup(db, key, { staffId: staff, branchId: branch, nik }).catch((e) => {
    if (e instanceof LookupInputError) throw new CommandError("ERR_INVALID_INPUT");
    throw e;
  }), "cari-nakes");
}
export async function codeMapAction(p: SatusehatState, f: FormData): Promise<SatusehatState> {
  const key = str(f, "key");
  const item = str(f, "item");
  const code = str(f, "code");
  const display = str(f, "display");
  if (!UUID.test(key) || !UUID.test(item)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (!/^[0-9]{2}(\.[0-9]{1,2})?$/.test(code)) return next(p, { error: "Kode ICD-9 CM berbentuk 2 angka, boleh diikuti titik dan 1–2 angka.", values: typed(f, "code", "display") });
  if (display.length < 2) return next(p, { error: "Tulis nama tindakan ICD-9 CM.", values: typed(f, "code", "display") });
  return run(p, f, (db) => setCodeMap(db, key, { itemId: item, code, display }), "peta", typed(f, "code", "display"));
}
export async function credentialAction(p: SatusehatState, f: FormData): Promise<SatusehatState> {
  const key = str(f, "key");
  const branch = str(f, "cabang");
  const environment = str(f, "environment");
  const organizationId = str(f, "organization");
  const clientId = str(f, "client");
  const secret = typeof f.get("secret") === "string" ? (f.get("secret") as string) : "";
  if (!UUID.test(key) || !UUID.test(branch) || (environment !== "sandbox" && environment !== "production")) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (!IHS.test(organizationId) || clientId.length < 3 || secret.length < 8) return next(p, { error: "Lengkapi ID organisasi, client ID dan client secret.", values: typed(f, "organization", "client") });
  return run(p, f, (db) => setCredentials(db, key, { branchId: branch, environment, organizationId, clientId, clientSecret: secret }), "kredensial", typed(f, "organization", "client"));
}
export async function revokeAction(p: SatusehatState, f: FormData): Promise<SatusehatState> {
  const id = str(f, "credential");
  if (!UUID.test(id)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db) => revokeCredentials(db, id), "dicabut");
}
