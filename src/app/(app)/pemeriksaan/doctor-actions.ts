"use server";
// Whose patient (0673, PR-10): Mulai Pemeriksaan and Ambil Alih, Atur Dokter / Serahkan / Lepas, and Panggil ke Ruang Periksa. The database decides who may
// and refuses a press made on an older view; what is so now is read again and said with the name and the hour.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Db } from "../../../db/rls/context";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { examQueue, startExam } from "../../../modules/clinical/exam/exam";
import { requestContext } from "../../../modules/org/context/store";
import { callToRoom, setVisitDoctor, visitDoctor, type VisitDoctor } from "../../../modules/visits/doctor";
import { seenCall } from "../../../modules/visits/queue/queue";
import { activeZone } from "../active-zone";
import { type CallAnswer, calledMeanwhile } from "../antrean/call-again-text";
import { time } from "../antrean/labels";
import { act, type Answer, refuse, text, UUID } from "./action-context";
import { ownRead } from "./own-read";

const NOT_FOUND = "Kunjungan ini tidak ditemukan di cabang ini. Muat ulang halaman.";
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak bisa mengubah dokter pasien ini. Minta dokter yang memegangnya, front office, atau penanggung jawab klinik.",
  ERR_NOT_FOUND: NOT_FOUND,
  ERR_VERSION_CONFLICT: "Data kunjungan ini baru saja berubah. Muat ulang halaman, lalu ulangi bila perlu.",
  ERR_INVALID_INPUT: "Periksa lagi isiannya.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  visit_closed: "Kunjungan ini sudah selesai.",
  other_doctor: "Pasien ini sudah dipegang dokter lain. Tekan Ambil Alih bila Anda yang memeriksa.",
  exam_of_colleague: "Pemeriksaan sudah dimulai dokter lain. Buka lembarnya, lalu pakai Ambil Alih di sana.",
  exam_started: "Pemeriksaan sudah dimulai. Serahkan lewat lembar pemeriksaan.",
  doctor_changed: "Dokter pasien ini baru saja berubah. Periksa lagi, lalu ulangi bila perlu.",
  doctor_same: "Pasien ini memang sudah dipegang dokter itu.",
  "doctor not found": "Dokter itu tidak bisa dipilih: izin praktiknya tidak berlaku di cabang ini. Pilih dokter lain.",
  reason: "Tulis alasan 3 sampai 200 huruf, atau kosongkan.",
  no_ticket: "Pasien ini tidak punya nomor antrean yang masih berjalan. Panggil langsung namanya.",
  "room not found": "Ruang itu tidak bisa dipakai lagi di cabang ini. Muat ulang halaman, lalu pilih ruang lain.",
  called_meanwhile: "Nomor ini baru saja dipanggil orang lain. Muat ulang halaman sebelum memanggil lagi.",
};

/** The command, and why it was refused: the frame gives only the sentence. */
async function run(p: Answer, f: FormData, copy: Record<string, string>, fn: (db: Db, key: string) => Promise<unknown>) {
  let why = "";
  const s = await act(p, f, () => "Tersimpan.", copy, (db, key) => fn(db, key).catch((e) => { why = (e as { reason?: string }).reason ?? ""; throw e; }));
  return { s, why };
}
function refresh(visit: string) {
  for (const path of ["/pemeriksaan", `/pemeriksaan/${visit}`, "/antrean", "/hari-ini"]) revalidatePath(path);
}
const changed = (d: VisitDoctor | null) =>
  `${d ? `Dokter pasien ini baru saja berubah menjadi ${d.name}.` : "Dokter pasien ini baru saja dilepas."} Periksa lagi, lalu ulangi bila perlu.`;
/** Who holds her now, after a refusal; null when that could not be read, so the plain sentence stays. */
const holder = (visit: string) => ownRead("visit doctor", async (db) => ({ now: await visitDoctor(db, visit) }));

export async function startAction(p: Answer, f: FormData): Promise<Answer> {
  const visit = text(f, "visit"), seen = text(f, "seen");
  if (!UUID.test(visit)) return refuse(p, NOT_FOUND);
  const { s, why } = await run(p, f, { ...COPY, ERR_FORBIDDEN: "Hanya dokter cabang ini yang memeriksa." }, (db, key) => startExam(db, key, visit, UUID.test(seen) ? seen : null, text(f, "take") === "on"));
  if (s.ok) {
    refresh(visit);
    redirect(`/pemeriksaan/${visit}`);
  }
  if (!["other_doctor", "doctor_changed", "exam_of_colleague"].includes(why)) return s;
  const d = await holder(visit);
  // Not refreshed: the page would show the colleague's sheet at once and take the button away together with this sentence.
  if (why === "exam_of_colleague") return d?.now ? { ...s, error: `Pemeriksaan sudah dimulai ${d.now.name}. Buka lembarnya, lalu pakai Ambil Alih di sana.` } : s;
  refresh(visit); // the button now says whose patient she is
  if (!d) return s;
  if (why === "doctor_changed") return { ...s, error: changed(d.now) };
  return d.now ? { ...s, error: `Pasien ini sudah dipegang ${d.now.name}${d.now.since ? `, pukul ${time(new Date(d.now.since), await activeZone())}` : ""}. Tekan Ambil Alih bila Anda yang memeriksa.` } : s;
}

// "lepas": back to nobody. An empty choice is no choice, never a release.
export async function setDoctorAction(p: Answer, f: FormData): Promise<Answer> {
  const visit = text(f, "visit"), doctor = text(f, "doctor"), seen = text(f, "seen");
  if (!UUID.test(visit)) return refuse(p, NOT_FOUND);
  if (doctor !== "lepas" && !UUID.test(doctor)) return refuse(p, "Pilih dokternya dulu.");
  const copy = doctor === "lepas" ? { ...COPY, doctor_same: "Pasien ini memang belum ada dokternya." } : COPY;
  const { s, why } = await run(p, f, copy, (db, key) => setVisitDoctor(db, key, visit, doctor === "lepas" ? null : doctor, UUID.test(seen) ? seen : null, text(f, "reason") || null));
  if (s.ok || why) refresh(visit);
  const d = why === "doctor_changed" ? await holder(visit) : null;
  return d ? { ...s, error: changed(d.now) } : s;
}

export async function roomCallAction(p: CallAnswer, f: FormData): Promise<CallAnswer> {
  const visit = text(f, "visit"), room = text(f, "room");
  if (!UUID.test(visit) || !UUID.test(room)) return refuse(p, UUID.test(visit) ? "Pilih ruang periksanya dulu." : NOT_FOUND);
  const { s, why } = await run(p, f, { ...COPY, ERR_FORBIDDEN: "Hanya dokter cabang ini yang memanggil ke ruang periksa." },
    (db, key) => callToRoom(db, key, visit, room, seenCall(text(f, "seen_at"), text(f, "seen_room")), text(f, "again") === "on"));
  if (s.ok) refresh(visit);
  if (why !== "called_meanwhile") return s;
  const rc = await requestContext();
  const branch = rc.kind === "ok" ? rc.active.context.activeBranchId : null;
  const q = branch ? await ownRead("called number", (db) => examQueue(db, branch)) : null;
  const t = q?.visits.find((v) => v.id === visit)?.ticket;
  return { ...s, ...calledMeanwhile(t && { number: t.number, room: t.room_name, by: t.called_by_name, at: t.called_at ? time(new Date(t.called_at), await activeZone()) : null }, q?.rooms?.find((r) => r.id === room)) };
}
