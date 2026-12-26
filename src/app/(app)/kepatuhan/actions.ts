"use server";
// Kepatuhan actions (UX-58, PR-97): Unggah Bukti (a new file version) and Setujui / Tolak /
// Cabut on the newest version. The compliance functions refuse roles outside 07, the
// uploader deciding their own file, and other tenants' items.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { CLINIC_CLOSED } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { adoptProposal, decideEvidence, EvidenceFileError, MAX_BYTES, uploadEvidence } from "../../../modules/compliance/compliance";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";

export type EvidenceState = { error?: string; ok?: string };

const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses ke bukti ini.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_INVALID_INPUT: "Isian belum lengkap atau tanggalnya tidak sesuai.",
  ERR_INVALID_FILE: "Berkas harus PDF, PNG atau JPEG, paling besar 5 MB.",
  ERR_NOT_FOUND: "Bukti tidak ditemukan.",
  ERR_VERSION_CONFLICT: "Bukti ini sudah berubah (diputuskan atau ada berkas baru). Muat ulang lalu periksa lagi.",
  ERR_APPROVER_IS_REQUESTER: "Yang mengajukan tidak dapat menyetujuinya sendiri.",
};
const KEY = /^[a-z][a-z0-9_]{2,60}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
// A real calendar date (2026-02-31 is not one).
const realDate = (s: string) => DATE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

async function inContext(f: FormData, fn: Parameters<typeof withTenantContext>[2]): Promise<EvidenceState | null> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: MESSAGES.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    await withTenantContext(await appPool(), rc.active.context, fn);
    return null;
  } catch (e) {
    if (e instanceof EvidenceFileError) return { error: e.message };
    if (e instanceof CommandError) return { error: MESSAGES[e.code] ?? "Belum tersimpan. Coba lagi." };
    return { error: unsure("kepatuhan", e, "Belum pasti tersimpan. Muat ulang untuk melihat keadaannya.") };
  }
}

export async function uploadAction(_p: EvidenceState, f: FormData): Promise<EvidenceState> {
  const key = String(f.get("key") ?? "");
  const file = f.get("file");
  const expert = String(f.get("expert") ?? "").trim();
  const date = String(f.get("date") ?? "");
  if (!KEY.test(key)) return { error: MESSAGES.ERR_NOT_FOUND };
  if (!(file instanceof File) || file.size === 0) return { error: "Pilih berkas PDF, PNG atau JPEG." };
  if (file.size > MAX_BYTES) return { error: "Berkas lebih dari 5 MB." };
  if (expert.length < 2 || expert.length > 120) return { error: "Tulis nama penyusun dokumen (2 sampai 120 huruf)." };
  if (!realDate(date)) return { error: "Isi tanggal dokumen seperti yang tertulis di dokumennya." };
  if (date > today()) return { error: "Tanggal dokumen tidak boleh di masa depan." };
  const content = Buffer.from(await file.arrayBuffer());
  let created = true;
  const r = await inContext(f, async (db) => {
    created = (await uploadEvidence(db, { obligationKey: key, fileName: file.name, content, expertName: expert, documentDate: date })).created;
  });
  if (r) return r;
  revalidatePath("/kepatuhan");
  revalidatePath(`/kepatuhan/${key}`);
  return created ? { ok: "Bukti diunggah. Siapa yang menyetujuinya tertulis di atas." } : { error: "Berkas ini sama dengan berkas terbaru, jadi tidak disimpan lagi." };
}

// The app's own proposal, signed by a named person of the clinic (0326): name and position are typed, never filled in here.
export async function adoptAction(_p: EvidenceState, f: FormData): Promise<EvidenceState> {
  const key = String(f.get("key") ?? "");
  const version = Number(f.get("version"));
  const name = String(f.get("name") ?? "").trim();
  const position = String(f.get("position") ?? "").trim();
  if (!KEY.test(key) || !Number.isInteger(version)) return { error: MESSAGES.ERR_NOT_FOUND };
  if (name.length < 2 || name.length > 120) return { error: "Tulis nama lengkap (2 sampai 120 huruf)." };
  if (position.length < 2 || position.length > 120) return { error: "Tulis jabatan (2 sampai 120 huruf)." };
  if (f.get("accept") !== "ya") return { error: "Centang pernyataan tanggung jawab lebih dulu." };
  const r = await inContext(f, (db) => adoptProposal(db, { obligationKey: key, version, name, position, accept: true }));
  if (r) return r;
  revalidatePath("/kepatuhan");
  revalidatePath(`/kepatuhan/${key}`);
  return { ok: "Usulan ditandatangani. Siapa yang mengaktifkannya tertulis di atas." };
}

export async function decideAction(_p: EvidenceState, f: FormData): Promise<EvidenceState> {
  const key = String(f.get("key") ?? "");
  const item = String(f.get("item") ?? "");
  const fileId = String(f.get("file") ?? "");
  const decision = String(f.get("decision") ?? "");
  const reason = String(f.get("reason") ?? "").trim();
  const valid = String(f.get("valid") ?? "");
  const seen = String(f.get("seen") ?? "");
  if (!/^\d{1,6}$/.test(seen)) return { error: MESSAGES.ERR_VERSION_CONFLICT };
  if (!KEY.test(key) || !UUID.test(item) || !UUID.test(fileId) || !["approved", "rejected", "revoked"].includes(decision)) return { error: MESSAGES.ERR_NOT_FOUND };
  if (decision !== "approved" && (reason.length < 3 || reason.length > 500)) return { error: "Tulis alasannya (3 sampai 500 huruf)." };
  if (valid && !realDate(valid)) return { error: "Tanggal berlaku belum benar." };
  if (valid && valid < today()) return { error: "Tanggal berlaku tidak boleh di masa lalu." };
  const r = await inContext(f, (db) => decideEvidence(db, item, fileId, decision as "approved" | "rejected" | "revoked", reason || undefined, valid || undefined, Number(seen)));
  if (r) return r;
  revalidatePath("/kepatuhan");
  revalidatePath(`/kepatuhan/${key}`);
  return { ok: decision === "approved" ? "Disetujui." : decision === "rejected" ? "Ditolak." : "Dicabut." };
}
