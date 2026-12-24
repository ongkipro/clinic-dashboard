"use server";
// Dokumen Cabang (N07): record one paper of one branch with its file. A renewal or a correction is a new record. The database decides who may
// (Owner, Admin Pusat), the branch, the dates and the file type; the command key makes a double press one record. The key is kept (n stays)
// after a refusal before the database and after an unknown outcome, so a retry is not a second paper (HYG-AUDIT-95, kasir/retry.ts).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { MAX_BYTES } from "../../../../modules/compliance/compliance";
import { isOpenKind, isPaperKind, PAPERS } from "../../../../modules/compliance/paper-kinds";
import { recordPaper } from "../../../../modules/compliance/papers";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { nAfter } from "../../kasir/retry";

export type PaperState = { error?: string; ok?: string; n?: number };

const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner atau Admin Pusat yang dapat mencatat dokumen cabang.",
  ERR_NOT_FOUND: "Cabang tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Isian belum lengkap atau tanggalnya tidak sesuai.",
  ERR_INVALID_FILE: "Berkas harus PDF, PNG atau JPEG, paling besar 5 MB.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka, sedang ditangguhkan, atau sudah berhenti. Hubungi Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi berbeda. Muat ulang halaman, lalu lihat daftar dokumen.",
  dates: "Tanggal dokumen tidak boleh setelah hari ini, dan Berlaku sampai tidak boleh sebelum tanggal dokumen.",
  title: "Isi nama dokumennya, 2 sampai 120 huruf.",
  valid_until: "Isi tanggal Berlaku sampai seperti di dokumennya.",
};
const realDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

export async function recordPaperAction(p: PaperState, f: FormData): Promise<PaperState> {
  const answer = (s: PaperState): PaperState => ({ ...s, n: (p.n ?? 0) + 1 });
  const stay = (error: string): PaperState => ({ error, n: p.n ?? 0 });
  const key = str(f, "key");
  const branch = str(f, "branch");
  const kind = str(f, "kind");
  const issuer = str(f, "issuer");
  const number = str(f, "number");
  const documentDate = str(f, "document_date");
  const validUntil = str(f, "valid_until");
  const note = str(f, "note");
  const title = str(f, "title");
  const file = f.get("file");
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(MESSAGES.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  if (!UUID.test(key)) return answer({ error: "Isian belum bisa dikirim. Tekan Simpan Dokumen sekali lagi." }); // only a remount draws a valid key
  if (!UUID.test(branch) || !isPaperKind(kind)) return stay(MESSAGES.ERR_NOT_FOUND);
  const open = isOpenKind(kind);
  if (open && (title.length < 2 || title.length > 120)) return stay(MESSAGES.title);
  if (issuer.length < 2 || issuer.length > 120) return stay(`Isi ${PAPERS[kind].issuer}, 2 sampai 120 huruf.`);
  if (number && (number.length < 2 || number.length > 80)) return stay("Nomor dokumen 2 sampai 80 huruf atau angka.");
  if (!realDate(documentDate)) return stay("Isi tanggal dokumen.");
  if (validUntil ? !realDate(validUntil) : PAPERS[kind].needsDate) return stay(MESSAGES.valid_until);
  if (note.length > 300) return stay("Catatan paling panjang 300 huruf.");
  if (!(file instanceof File) || file.size === 0) return stay("Pilih berkas dokumennya.");
  if (file.size > MAX_BYTES) return stay("Berkas lebih dari 5 MB. Pilih berkas yang lebih kecil.");
  const content = Buffer.from(await file.arrayBuffer());
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) =>
      recordPaper(db, key, branch, { kind, number, issuer, documentDate, validUntil, note, fileName: file.name, content, title: open ? title : null, private: kind === "perjanjian" && str(f, "private") === "1" }));
  } catch (e) {
    if (e instanceof CommandError) return { error: MESSAGES[(e as { reason?: string }).reason ?? ""] ?? MESSAGES[e.code] ?? "Belum tersimpan. Coba lagi.", n: nAfter(p, e) };
    console.error("dokumen cabang: save failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Dokumen belum pasti tersimpan. Tekan Simpan Dokumen lagi, dokumennya tidak akan tercatat dua kali.", n: nAfter(p, e) };
  }
  revalidatePath("/kepatuhan/dokumen");
  return answer({ ok: `${open ? title : PAPERS[kind].label} disimpan.${validUntil ? " Pengingat muncul 60, 30 dan 7 hari sebelum tanggal habisnya." : ""}` });
}
