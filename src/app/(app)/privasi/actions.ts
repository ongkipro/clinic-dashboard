"use server";
// Privasi actions (UX-30 ▸ Privasi, PR-92, T-039): Terbitkan Versi Baru (consent text, T-038's writer),
// Tambah / Ubah / Nonaktifkan pemroses, Catat Kebocoran, Nilai, Simpulkan, Tutup, Tambah Pemberitahuan
// (with its evidence file). Each refuses a form rendered in another context first (HYG-009 B2-1); the
// database decides who may (the privacy officers). Every write carries the form's per-mount key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { known } from "../kasir/retry";
import { CommandError } from "../../../lib/command";
import { keep, str, UUID, wibTime } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { draftRefusal } from "../../../modules/catalog/service/consent-starters";
import { MAX_BYTES } from "../../../modules/compliance/compliance";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { publishConsentTextKeyed } from "./publish";
import {
  addNotice, assessBreach, closeBreach, concludeBreach, NoticeFileError, recordBreach, saveProcessor, setProcessorActive,
} from "../../../modules/privacy/privacy";

export type PrivState = { error?: string; ok?: string; values?: Record<string, string>; n?: number };

const PURPOSES = ["care_notice", "clinical_photo", "marketing_wa", "publication"];
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner atau petugas pelindungan data yang dapat mengubah ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  not_open: "Kebocoran ini sudah dinilai.",
  not_assessed: "Nilai kebocoran ini dulu.",
  not_concluded: "Simpulkan dulu: diberitahukan atau tidak wajib diberitahukan.",
  notice_required: "Tambahkan bukti pemberitahuan sebelum menandai diberitahukan.",
  reason: "Tulis alasan tidak wajib diberitahukan (10–1000 huruf).",
  breach: "Isi waktu diketahui (tidak di masa depan), uraian (10–2000 huruf) dan kategori data.",
  notice: "Isi penerima, waktu kirim (setelah diketahui, tidak di masa depan), saluran dan ringkasan isi (10–2000 huruf).",
  processor: "Lengkapi nama, layanan, kategori data dan lokasi; pemroses lintas negara wajib punya dasar transfer.",
};
const done = (prev: PrivState, s: PrivState): PrivState => ({ ...s, n: (prev.n ?? 0) + 1 });
// A refusal before the database keeps n, so the form keeps its key: it may be the one of an unknown outcome (HYG-AUDIT-96). Only a malformed key rotates.
const stay = (prev: PrivState, s: PrivState): PrivState => ({ ...s, n: prev.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof NoticeFileError) return e.message === "file missing, too large or checksum mismatch" ? "Berkas tidak dapat dibaca. Unggah ulang." : e.message.startsWith("only") ? "Berkas harus PDF, PNG atau JPEG." : e.message;
  if (e instanceof CommandError) return COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("privasi", e);
};

async function write<R>(prev: PrivState, f: FormData, work: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0], key: string) => Promise<R>, ok: string | ((r: R) => string)) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(prev, { error: COPY.ERR_FORBIDDEN, values: keep(f) });
  if (staleContext(f, rc.active.context)) return stay(prev, { error: STALE_CONTEXT, values: keep(f) });
  const key = str(f, "key");
  if (!UUID.test(key)) return done(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => work(db, key));
  } catch (e) {
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-22, the kasir rule). A refused
    // file (NoticeFileError) is checked before the command, so it keeps the key as well.
    if (!known(e)) return { ...prev, error: message(e), ok: undefined, values: keep(f), n: prev.n ?? 0 };
    return done(prev, { error: message(e), values: keep(f) });
  }
  revalidatePath("/privasi");
  return done(prev, { ok: typeof ok === "string" ? ok : ok(r) });
}

export async function publishTextAction(prev: PrivState, f: FormData): Promise<PrivState> {
  const purpose = str(f, "purpose");
  const body = str(f, "body");
  if (!PURPOSES.includes(purpose) || body.length < 10 || body.length > 5000) return stay(prev, { error: "Pilih jenis persetujuan dan tulis teksnya (10–5000 huruf).", values: keep(f) });
  const draft = draftRefusal(body);
  if (draft) return stay(prev, { error: draft, values: keep(f) });
  // The question named the version this text becomes (`latest`: the newest one on the page). When somebody published another text in between,
  // this one is not put over it unseen: the throw undoes the publish, and the page comes back with the newer text beside the typed one.
  const latest = str(f, "latest");
  let newer = false;
  const s = await write(prev, f, async (db, key) => {
    const r = await publishConsentTextKeyed(db, key, { purpose: purpose as never, body });
    newer = !r.replayed && latest !== "" && r.version !== Number(latest) + 1;
    if (newer) throw new CommandError("ERR_VERSION_CONFLICT");
    return r;
  }, (r) => (r.replayed ? `Versi ${r.version} sudah diterbitkan sebelumnya; tidak ada versi baru.` : `Versi ${r.version} diterbitkan.`));
  if (!newer) return s;
  revalidatePath("/privasi");
  return { ...s, error: "Orang lain baru saja menerbitkan teks untuk jenis ini. Baca dulu teksnya di halaman ini; tulisan Anda masih ada di sini." };
}

export async function processorAction(prev: PrivState, f: FormData): Promise<PrivState> {
  const id = str(f, "id");
  const role = str(f, "role");
  if (id && !UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND, values: keep(f) });
  if (role !== "processor" && role !== "sub_processor") return stay(prev, { error: COPY.processor, values: keep(f) });
  const cross = f.get("cross_border") === "on";
  return write(prev, f, (db, key) => saveProcessor(db, key, id || null, {
    name: str(f, "name"), service: str(f, "service"), data_categories: str(f, "data_categories"), location: str(f, "location"), role,
    cross_border: cross, transfer_basis: cross ? str(f, "transfer_basis") : null, agreement_ref: str(f, "agreement_ref") || null,
  }), id ? "Pemroses diperbarui." : "Pemroses ditambahkan.");
}

export async function processorActiveAction(prev: PrivState, f: FormData): Promise<PrivState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND, values: keep(f) });
  const active = str(f, "active") === "true";
  return write(prev, f, (db, key) => setProcessorActive(db, key, id, active), active ? "Pemroses diaktifkan." : "Pemroses dinonaktifkan.");
}

export async function recordBreachAction(prev: PrivState, f: FormData): Promise<PrivState> {
  const aware = wibTime(str(f, "aware_at"));
  const affected = str(f, "affected_count");
  const count = affected === "" ? null : Number(affected);
  if (!aware || (count !== null && (!Number.isInteger(count) || count < 0))) return stay(prev, { error: COPY.breach, values: keep(f) });
  return write(prev, f, (db, key) => recordBreach(db, key, { awareAt: aware, description: str(f, "description"), affectedCount: count, dataCategories: str(f, "data_categories") }), "Kebocoran dicatat. Batas 3×24 jam berjalan dari waktu diketahui.");
}

export async function assessAction(prev: PrivState, f: FormData): Promise<PrivState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND, values: keep(f) });
  const result = str(f, "result");
  if (result && (result.length < 3 || result.length > 500)) return stay(prev, { error: "Tulis hasil penilaian 3 sampai 500 huruf, atau kosongkan.", values: keep(f) });
  return write(prev, f, (db, key) => assessBreach(db, key, id, result || null), "Kebocoran dinilai.");
}

export async function concludeAction(prev: PrivState, f: FormData): Promise<PrivState> {
  const id = str(f, "id");
  const notifiable = str(f, "notifiable");
  if (!UUID.test(id) || (notifiable !== "yes" && notifiable !== "no")) return stay(prev, { error: COPY.ERR_NOT_FOUND, values: keep(f) });
  return write(prev, f, (db, key) => concludeBreach(db, key, id, notifiable === "yes", notifiable === "yes" ? null : str(f, "reason")),
    notifiable === "yes" ? "Ditandai diberitahukan." : "Ditandai tidak wajib diberitahukan.");
}

export async function closeAction(prev: PrivState, f: FormData): Promise<PrivState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND, values: keep(f) });
  return write(prev, f, (db, key) => closeBreach(db, key, id), "Kebocoran ditutup.");
}

export async function noticeAction(prev: PrivState, f: FormData): Promise<PrivState> {
  const id = str(f, "id");
  const kind = str(f, "recipient_kind");
  const sent = wibTime(str(f, "sent_at"));
  const file = f.get("file");
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND, values: keep(f) });
  if (!["data_subjects", "authority", "other"].includes(kind) || !sent) return stay(prev, { error: COPY.notice, values: keep(f) });
  if (!(file instanceof File) || file.size === 0) return stay(prev, { error: "Pilih berkas bukti (PDF, PNG atau JPEG).", values: keep(f) });
  if (file.size > MAX_BYTES) return stay(prev, { error: "Berkas lebih dari 5 MB.", values: keep(f) });
  const content = Buffer.from(await file.arrayBuffer());
  return write(prev, f, (db, key) => addNotice(db, key, id, {
    recipientKind: kind as never, recipient: str(f, "recipient"), sentAt: sent, channel: str(f, "channel"), contentSummary: str(f, "content_summary"), fileName: file.name, content,
  }), "Bukti pemberitahuan disimpan.");
}
