"use server";
// Keluhan actions (UX-28, PR-43, CLIN-016, CLIN-024; T-057): Laporkan Keluhan, Tangani, Ubah Triase, Catatan,
// Selesaikan and Buka Kembali. Each refuses a form rendered in another context first (HYG-009 B2-1), carries the
// form's idempotency key (rotated after every answer: n), and lets the database decide authority and validity.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { cutOff } from "../../../lib/whole-image";
import {
  type ComplaintKind, type ComplaintSource, flagComplaint, noteComplaint, type Outcome, reopenComplaint, type ServiceCategory, takeComplaint,
  type Triage, triageComplaint,
} from "../../../modules/clinical/complaints/complaints";
import {
  addComplaintContact, addComplaintPhoto, type CloseInput, closeComplaint, type ContactChannel, removeComplaintPhoto, setComplaintSubject, type SubjectKind,
} from "../../../modules/clinical/complaints/followed";
import { configuredInboxPort } from "../../../modules/messaging/cloud/cloud";
import { openMessagePhoto } from "../../../modules/messaging/inbox/media";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { nAfter } from "../kasir/retry";
import { CATEGORY_LABEL, CHANNEL_LABEL, OUTCOME_LABEL, TRIAGE } from "./labels";

export type ComplaintFormState = { error?: string; ok?: string; n?: number; taskId?: string };

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah keluhan ini.",
  ERR_NOT_FOUND: "Keluhan, pasien, atau kunjungan tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Keluhan sudah berubah. Muat ulang halaman untuk melihat keadaan terbaru.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, string> = {
  already_taken: "Keluhan ini sudah ditangani staf lain. Muat ulang halaman.",
  resolved: "Keluhan ini sudah selesai.",
  triage_changed: "Triase keluhan ini baru saja diubah staf lain. Muat ulang halaman dan baca keadaan terbarunya dulu.",
  not_resolved: "Keluhan ini belum selesai.",
  triage_required: "Pilih triase.",
  only_doctor_lowers: "Hanya dokter yang menurunkan triase. Minta dokter memeriksa keluhan ini.",
  lower_note: "Tulis alasan menurunkan triase (minimal 3 huruf).",
  doctor_closes_red: "Keluhan merah hanya diselesaikan oleh dokter. Minta dokter menyelesaikannya.",
  doctor_looks_first: "Keluhan kuning diselesaikan setelah dokter melihatnya. Minta dokter menulis catatan dulu.",
  better_required: "Pilih jawaban pasien: sudah membaik atau belum.",
  not_better: "Menurut pasien keluhannya belum membaik, jadi keluhan tetap terbuka. Hubungi pasien lagi dulu.",
  two_tries_first: "Catat paling sedikit dua kali pasien tidak terhubung sebelum menyelesaikan tanpa jawabannya.",
  next_on_required: "Pilih tanggal untuk menghubungi pasien lagi.",
  next_on: "Pilih tanggal hari ini sampai 60 hari ke depan.",
  no_photo_consent: "Pasien belum memberi izin foto klinis. Minta izinnya di Data Pasien dulu.",
  bc_face_only: "Peran Anda hanya mengambil foto wajah. Minta dokter atau perawat untuk foto lain.",
  photos_full: "Sudah ada 8 foto di keluhan ini. Hapus yang tidak perlu dulu.",
  photo_there: "Foto ini sudah ada di keluhan.",
  photo_cut: "Foto tidak terkirim utuh, jadi belum disimpan. Pilih lagi fotonya, lalu tekan Tambah Foto.",
  photo_type: "Foto tidak bisa dibaca. Pakai JPEG, PNG, atau WebP, paling besar 5 MB.",
  exif: "Foto masih membawa data kamera atau lokasi. Pilih ulang fotonya di halaman ini.",
  "subject not found": "Tindakan atau produk itu tidak ditemukan pada pasien ini. Muat ulang halaman.",
  "not your photo": "Hanya yang menambahkan foto, atau dokter, yang bisa menghapusnya.",
  "role may not take photos": "Peran Anda tidak mengambil foto klinis. Minta BC, perawat, atau dokter.",
  message_source_not_ready: "Keluhan dari pesan pasien belum tersedia.",
  "role may not raise this complaint": "Peran Anda tidak dapat melaporkan keluhan jenis ini.",
  "complaint for another branch": "Keluhan hanya bisa dilaporkan untuk cabang yang sedang Anda pakai. Ganti cabang dulu.",
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const next = (p: ComplaintFormState, s: ComplaintFormState): ComplaintFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// The key rule of HYG-AUDIT-95: a refusal before the database and an unknown outcome keep n, so the same key is sent again; an answer moves it.
const stay = (p: ComplaintFormState, error: string): ComplaintFormState => ({ error, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("keluhan", e);
};
async function run<R>(p: ComplaintFormState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<R>, task?: (r: R) => string): Promise<ComplaintFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    return { error: message(e), n: nAfter(p, e) };
  }
  revalidatePath("/keluhan", "layout");
  return next(p, { ok, ...(task ? { taskId: task(r) } : {}) });
}

// Laporkan Keluhan: a patient (from today's visit list) or a visit; klinis with triage, layanan with a category.
export async function flagAction(p: ComplaintFormState, f: FormData): Promise<ComplaintFormState> {
  const target = str(f, "target"); // "<patient>:<visit>"
  const [patientId, visitId] = target.split(":");
  const kind = str(f, "kind") as ComplaintKind;
  const summary = str(f, "summary");
  const branch = str(f, "branch");
  if (!UUID.test(patientId ?? "") || !UUID.test(visitId ?? "")) return stay(p, "Pilih pasien dari kunjungan hari ini.");
  if (kind !== "klinis" && kind !== "layanan") return stay(p, "Pilih jenis keluhan.");
  if (summary.length < 3) return stay(p, "Tulis ringkasan keluhan (minimal 3 huruf).");
  const triage = str(f, "triage");
  const category = str(f, "category");
  if (kind === "klinis" && !(triage in TRIAGE)) return stay(p, "Pilih triase.");
  if (kind === "layanan" && !(category in CATEGORY_LABEL)) return stay(p, "Pilih kategori keluhan layanan.");
  const source: ComplaintSource = str(f, "source") === "pharmacist" ? "pharmacist" : "visit_note";
  return run(p, f, "Keluhan dilaporkan.", (db, key) => flagComplaint(db, key, {
    patientId, visitId, kind, source, summary,
    ...(kind === "klinis" ? { triage: triage as Triage } : { category: category as ServiceCategory }),
    ...(UUID.test(branch) ? { branchId: branch } : {}),
  }), (r) => r.taskId);
}

function task(f: FormData) {
  const t = str(f, "task");
  return UUID.test(t) ? t : null;
}
// The triage the page showed; a form without it (a service complaint, a page from before 0303) is not compared.
const seen = (f: FormData) => { const x = str(f, "seen"); return x in TRIAGE ? (x as Triage) : undefined; };
export async function takeAction(p: ComplaintFormState, f: FormData): Promise<ComplaintFormState> {
  const t = task(f);
  if (!t) return stay(p, COPY.ERR_NOT_FOUND);
  return run(p, f, "Keluhan Anda tangani.", (db, key) => takeComplaint(db, key, t));
}
export async function triageAction(p: ComplaintFormState, f: FormData): Promise<ComplaintFormState> {
  const t = task(f);
  const triage = str(f, "triage");
  if (!t) return stay(p, COPY.ERR_NOT_FOUND);
  const note = str(f, "note");
  if (!(triage in TRIAGE)) return stay(p, "Pilih triase.");
  if (note && note.length < 3) return stay(p, "Catatan minimal 3 huruf.");
  return run(p, f, "Triase diubah dan target waktu dihitung ulang.", (db, key) => triageComplaint(db, key, t, triage as Triage, note, seen(f)));
}
export async function noteAction(p: ComplaintFormState, f: FormData): Promise<ComplaintFormState> {
  const t = task(f);
  const note = str(f, "note");
  if (!t) return stay(p, COPY.ERR_NOT_FOUND);
  if (note.length < 3) return stay(p, "Tulis catatan (minimal 3 huruf).");
  return run(p, f, "Catatan tersimpan.", (db, key) => noteComplaint(db, key, t, note));
}
// Selesaikan asks the patient's answer first (VF-2): "belum" writes the contact and the next day down and leaves the complaint open.
export async function resolveAction(p: ComplaintFormState, f: FormData): Promise<ComplaintFormState> {
  const t = task(f);
  const [outcome, note, better, channel, nextOn] = ["outcome", "note", "better", "channel", "next_on"].map((k) => str(f, k));
  if (!t) return stay(p, COPY.ERR_NOT_FOUND);
  if (!["ya", "belum", "tidak_terhubung"].includes(better)) return stay(p, REASON.better_required);
  if (better !== "tidak_terhubung" && !(channel in CHANNEL_LABEL)) return stay(p, "Pilih cara menanyakannya.");
  if (better === "belum" && !DAY.test(nextOn)) return stay(p, REASON.next_on_required);
  if (better !== "belum" && !(outcome in OUTCOME_LABEL)) return stay(p, "Pilih hasil penanganan.");
  if (note.length < 3) return stay(p, better === "belum" ? "Tulis apa yang masih dirasakan pasien (minimal 3 huruf)." : "Tulis catatan penyelesaian (minimal 3 huruf).");
  if (better === "belum" && note.length > 500) return stay(p, "Catatan paling panjang 500 huruf.");
  return run(p, f, better === "belum" ? "Dicatat. Keluhan tetap terbuka sampai pasien membaik." : "Keluhan diselesaikan.", (db, key) => closeComplaint(db, key, t, {
    outcome: better === "belum" ? null : (outcome as Outcome), note, seen: seen(f), better: better as CloseInput["better"],
    ...(better !== "tidak_terhubung" ? { channel: channel as CloseInput["channel"] } : {}), ...(better === "belum" ? { nextOn } : {}),
  }));
}
export async function reopenAction(p: ComplaintFormState, f: FormData): Promise<ComplaintFormState> {
  const t = task(f);
  const note = str(f, "note");
  if (!t) return stay(p, COPY.ERR_NOT_FOUND);
  if (note.length < 3) return stay(p, "Tulis alasan membuka kembali (minimal 3 huruf).");
  return run(p, f, "Keluhan dibuka kembali.", (db, key) => reopenComplaint(db, key, t, note));
}

// Terkait tindakan atau produk (VF-2): "<kind>:<id>" of the patient's own finished treatments and handed products.
export async function subjectAction(p: ComplaintFormState, f: FormData): Promise<ComplaintFormState> {
  const t = task(f);
  const [kind, id] = str(f, "subject").split(":");
  if (!t) return stay(p, COPY.ERR_NOT_FOUND);
  if ((kind !== "tindakan" && kind !== "produk") || !UUID.test(id ?? "")) return stay(p, "Pilih tindakan atau produk.");
  return run(p, f, "Tersimpan.", (db, key) => setComplaintSubject(db, key, t, kind as SubjectKind, id));
}
export async function contactAction(p: ComplaintFormState, f: FormData): Promise<ComplaintFormState> {
  const t = task(f);
  const [how, answer, note, nextOn] = ["channel", "answer", "note", "next_on"].map((k) => str(f, k));
  if (!t) return stay(p, COPY.ERR_NOT_FOUND);
  if (how !== "rencana" && !(how in CHANNEL_LABEL)) return stay(p, "Pilih cara menghubungi.");
  if (how !== "rencana" && !["ya", "belum", "tidak_tahu", "tidak_terhubung"].includes(answer)) return stay(p, "Pilih jawaban pasien.");
  if (note && (note.length < 3 || note.length > 500)) return stay(p, "Catatan 3 sampai 500 huruf.");
  if (nextOn && !DAY.test(nextOn)) return stay(p, REASON.next_on);
  const reached = how !== "rencana" && answer !== "tidak_terhubung";
  if (how === "datang" && !reached) return stay(p, "Pasien yang datang ke klinik berarti terhubung. Pilih jawaban lain.");
  if (!nextOn && (!reached || answer === "belum")) return stay(p, REASON.next_on_required);
  return run(p, f, how === "rencana" ? "Tanggal menghubungi lagi tersimpan." : "Catatan kontak tersimpan.", (db, key) => addComplaintContact(db, key, t, {
    channel: how as ContactChannel, reached, ...(answer === "ya" || answer === "belum" ? { better: answer } : {}), note, ...(nextOn ? { nextOn } : {}),
  }));
}

// One photo: made by this browser (`full`, encoded again without camera data) or a photo of the patient's own chat (`message`), which the server opens as the acting
// person and copies, sealed, to the complaint.
export async function photoAction(p: ComplaintFormState, f: FormData): Promise<ComplaintFormState> {
  const t = task(f);
  const area = str(f, "area");
  const message_ = str(f, "message");
  const file = f.get("full");
  if (!t) return stay(p, COPY.ERR_NOT_FOUND);
  if (area !== "face" && area !== "body") return stay(p, "Pilih yang terlihat di foto: wajah atau tubuh.");
  if (message_ ? !UUID.test(message_) : !(file instanceof Blob && file.size > 0)) return stay(p, "Pilih foto dulu.");
  let bytes: Buffer;
  if (message_) {
    const rc = await requestContext();
    if (rc.kind !== "ok" || staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
    try {
      const pool = await appPool();
      bytes = (await openMessagePhoto((fn) => withTenantContext(pool, rc.active.context, fn), message_, { port: configuredInboxPort() })).bytes;
    } catch (e) {
      return stay(p, e instanceof CommandError ? "Foto dari pesan belum bisa diambil. Buka fotonya di Pesan, atau minta pasien mengirim ulang." : unsure("keluhan foto", e));
    }
  } else bytes = Buffer.from(await (file as Blob).arrayBuffer());
  if (message_ && cutOff(bytes)) return stay(p, "Foto di pesan ini tidak utuh. Minta pasien mengirim ulang fotonya.");
  return run(p, f, "Foto tersimpan.", (db, key) => addComplaintPhoto(db, key, t, { bytes, area, ...(message_ ? { messageId: message_ } : {}) }));
}
export async function photoRemoveAction(p: ComplaintFormState, f: FormData): Promise<ComplaintFormState> {
  const [photo, reason] = [str(f, "photo"), str(f, "reason")];
  if (!UUID.test(photo)) return stay(p, COPY.ERR_NOT_FOUND);
  if (reason.length < 3 || reason.length > 300) return stay(p, "Tulis alasan menghapus, 3 sampai 300 huruf.");
  return run(p, f, "Foto dihapus dari keluhan.", (db, key) => removeComplaintPhoto(db, key, photo, reason));
}
