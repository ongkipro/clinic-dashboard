"use server";
// Who has the patient, and where she is (0674): Ambil, Ambil Alih, Lepas, Serahkan ke Rekan and Pindah Ruang. None of them touches the performer or the commission.
import { revalidatePath } from "next/cache";
import { setVisitRoom, type Take, takeVisit } from "../../../modules/treatment/record";
import { roomList } from "../../../modules/treatment/treatment";
import { activeZone } from "../active-zone";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { hour } from "./labels";
import { own } from "./own";
import { NOTE_REASONS } from "./record-copy";

const path = "/ruang/[visitId]";
const TAKEN = "Pasien ini sudah diambil rekan. Muat ulang halaman untuk melihat siapa petugasnya.";
const LONG = "Pesan paling banyak 200 huruf.";
const reasons = { ...NOTE_REASONS, taken: TAKEN, note: LONG, already_mine: "Pasien ini sudah Anda ambil.", not_yours: "Pasien ini tidak sedang Anda pegang.",
  still_running: "Tindakan masih berjalan. Serahkan ke rekan, atau minta rekan menekan Ambil Alih." };
const DONE: Record<Take, string> = { take: "Diambil.", over: "Diambil alih.", release: "Dilepas." };
const lost = "Kunjungan tidak ditemukan. Muat ulang halaman.";

/** The list and both boards read again, also after a colleague was first: then the answer names who has her now. */
async function answered(s: PaperState, visit: string, next: string): Promise<PaperState> {
  if (!s.ok && s.error !== TAKEN) return s;
  revalidatePath("/ruang", "layout");
  if (s.ok) return s;
  const h = (await own("room-holder", (db) => roomList(db)))?.visits.find((v) => v.visit_id === visit)?.holder;
  return h ? { ...s, error: `Sudah diambil ${h.name}, ${hour(h.since, await activeZone())}. ${next}` } : { ...s, error: "Petugas pasien ini baru saja berubah. Lihat lagi, lalu ulangi bila masih perlu." };
}

export async function takeAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [visit, what, seen] = ["visit", "do", "seen"].map((k) => str(f, k));
  if (!UUID.test(visit) || !Object.hasOwn(DONE, what)) return stay(p, lost);
  const s = await runPaper(p, f, DONE[what as Take], { path, reasons }, (db, key) => takeVisit(db, key, visit, what as Take, seen || null));
  return answered(s, visit, "Pilih pasien lain, atau tekan Ambil Alih.");
}
export async function handAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [visit, staff, seen, note] = ["visit", "staff", "seen", "note"].map((k) => str(f, k));
  if (!UUID.test(visit)) return stay(p, lost);
  if (!UUID.test(staff)) return stay(p, "Pilih rekan yang menerima pasien ini.");
  if (note.length > 200) return stay(p, LONG);
  const s = await runPaper(p, f, "Pasien diserahkan ke rekan.", { path, reasons }, (db, key) => setVisitRoom(db, key, visit, undefined, staff, { seen: seen || null, note }));
  return answered(s, visit, "Tidak perlu diserahkan lagi.");
}
export async function moveAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [visit, room, seen] = ["visit", "room", "seen"].map((k) => str(f, k));
  if (!UUID.test(visit)) return stay(p, lost);
  if (!UUID.test(room)) return stay(p, "Pilih ruang tujuannya.");
  let name = "ruang lain";
  const s = await runPaper(p, f, "Dipindah.", { path, reasons }, async (db, key) => {
    await setVisitRoom(db, key, visit, room, seen || null, { seen: seen || null }); // whoever has her keeps her
    name = (await db.query<{ name: string }>(`select name from rooms where id = $1`, [room])).rows[0]?.name ?? name;
  });
  return answered(s.ok ? { ...s, ok: `Dipindah ke ${name}.` } : s, visit, "Lihat lagi, lalu pindahkan bila masih perlu.");
}
