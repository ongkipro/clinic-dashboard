"use server";
// Time in the room (CF-10, 0542): minutes at Anestesi Topikal and Pemulihan, "Menunggu Dokter", the assistant of a running treatment, and several notes with one code.
import { setAssistant, setTarget, setWait, signNotes, type Ticked } from "../../../modules/treatment/room-time";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { NOTE_REASONS } from "./record-copy";
import { roomProof } from "./step-up";

const path = "/ruang/[visitId]";
const moved = "Tahap tindakan ini sudah berpindah. Muat ulang halaman.";
const reasons = { minutes: "Tulis 1 sampai 180 menit.", stage_moved: moved, finished: "Tindakan ini sudah selesai. Muat ulang halaman.", wait_same: "Tanda ini sudah diubah petugas lain. Muat ulang halaman.",
  performer_only: "Hanya pelaksana, dokter supervisi, atau yang memulai tindakan yang memilih asisten.", same_assistant: "Itu sudah tercatat. Pilih yang lain.",
  assistant: "Staf itu pelaksananya, atau tidak bertugas sebagai dokter, perawat, atau terapis di cabang ini. Pilih staf lain." };

export async function targetAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, typed, off] = ["execution", "minutes", "off"].map((k) => str(f, k));
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (off === "1") return runPaper(p, f, "Waktu dihapus.", { path, reasons }, (db, key) => setTarget(db, key, execution, null));
  const minutes = /^\d{1,3}$/.test(typed) ? Number(typed) : 0;
  if (minutes < 1 || minutes > 180) return stay(p, reasons.minutes);
  return runPaper(p, f, `Waktu ${minutes} menit dihitung dari ${str(f, "drip") === "1" ? "Mulai Infus" : "awal tahap ini"}.`, { path, reasons }, (db, key) => setTarget(db, key, execution, minutes));
}
export async function waitAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, on] = [str(f, "execution"), str(f, "on") === "1"];
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, on ? "Ditandai menunggu dokter." : "Tanda menunggu dokter dilepas.", { path, reasons }, (db, key) => setWait(db, key, execution, on));
}
export async function helperAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, staff] = [str(f, "execution"), str(f, "staff")];
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (staff !== "none" && !UUID.test(staff)) return stay(p, "Pilih asistennya.");
  return runPaper(p, f, staff === "none" ? "Dicatat tanpa asisten." : "Asisten dicatat.", { path, reasons }, (db, key) => setAssistant(db, key, execution, staff === "none" ? null : staff));
}

const LEFT: Record<string, string> = { gone: "sudah tidak menunggu", changed: "berubah sejak halaman dibuka", note_changed: "berubah sejak halaman dibuka", points_changed: "titiknya berubah sejak halaman dibuka", product_missing: "produk belum dicatat", note_signed: "sudah ditandatangani" };
/** `note`: one value per ticked note, "execution|written_at|points|name"; the name only comes back in the answer to the same person. */
export async function signManyAction(p: PaperState, f: FormData): Promise<PaperState> {
  const rows = f.getAll("note").map((v) => String(v).split("|"));
  const ticked: Ticked[] = rows.map(([execution, seen, points]) => ({ execution, seen, points: Number(points) }));
  if (ticked.length === 0) return stay(p, "Centang catatan yang sudah Anda baca.");
  if (ticked.length > 50 || ticked.some((t) => !UUID.test(t.execution) || !t.seen || !Number.isInteger(t.points) || t.points < 0) || new Set(ticked.map((t) => t.execution)).size !== ticked.length) return stay(p, "Muat ulang halaman, lalu centang lagi.");
  let left: { execution: string; reason: string }[] = [];
  const s = await runPaper(p, f, "", { path: "/ruang/catatan", reasons: NOTE_REASONS, proof: () => roomProof(str(f, "totp_code"), true) }, async (db, key, _b, proof) => { left = (await signNotes(db, key, ticked, proof)).left; });
  if (s.error) return s;
  const names = left.map((l) => `${rows.find(([e]) => e === l.execution)?.slice(3).join("|").slice(0, 160) || "Satu catatan"} (${LEFT[l.reason] ?? "tidak dapat ditandatangani"})`);
  const n = ticked.length - left.length;
  const rest = names.length ? ` Belum ditandatangani: ${names.join("; ")}.` : "";
  return n === 0 ? { error: `Tidak ada yang ditandatangani.${rest}`, n: s.n } : { ok: `${n} catatan ditandatangani dan terkunci.${rest}`, n: s.n };
}
