"use server";
// Kartu Alat, the life of a device (GF-6, 0515): heads and cartridges, the machine's own counter, parts and paper of a repair, a service trip, the move to another branch.
import { redirect } from "next/navigation";
import { str, UUID } from "../../../../lib/form";
import { installHead, moveDevice, noteRepair, readCounter, removeHead, sendToService } from "../../../../modules/safety/device-life";
import { endOutage } from "../../../../modules/scheduling/outages/outages";
import { goodsRun, type GoodsState, stay } from "../../stok/run";

const DATE = /^\d{4}-\d{2}-\d{2}$/, WHOLE = /^\d{1,9}$/;
const REASON: Record<string, string> = {
  installed_on: "Tanggal pasang tidak boleh di masa depan atau sebelum kepala yang diganti dipasang.", head: "Periksa nama, ukuran, dan jumlah tembakannya.", head_removed: "Kepala ini sudah dilepas. Muat ulang halaman.",
  counter_reason: "Angkanya berbeda dari hitungan aplikasi. Tulis alasannya, 3 sampai 200 huruf.", count_changed: "Ada sesi yang baru dicatat. Muat ulang halaman lalu bandingkan lagi.", machine: "Tulis angka penghitung mesin.",
  repair_empty: "Isi suku cadang, pilih biaya, atau lampirkan berkas.", file_type: "Berkas harus PDF, JPG, atau PNG.", file: "Berkas tidak bisa dibaca. Pilih berkas lain, paling besar 5 MB.",
  to_branch: "Pilih cabang tujuan yang lain.", device_inactive: "Alat ini sudah nonaktif di cabang ini.", device_not_ready: "Alat ini masih bermasalah atau sedang dibawa servis. Selesaikan dulu, baru pindahkan.",
  device_booked: "Masih ada janji yang memakai alat ini. Pindahkan janjinya dulu di kalender, atau catat alatnya dibawa servis supaya janjinya muncul di Janji Terdampak.",
  device_label_used: "Cabang tujuan sudah punya alat dengan nama yang sama. Ubah dulu salah satu namanya di Pengaturan.", already_out: "Alat ini sudah dicatat tidak bisa dipakai pada waktu itu.", until: "Tanggal kembali paling cepat besok.",
  reason: "Tulis alasannya, 3 sampai 200 huruf.",
};
const at = { where: "logbook/alat", path: "/logbook", reason: REASON };
const reasonOf = (f: FormData) => { const r = str(f, "reason"); return r.length >= 3 && r.length <= 200 ? r : null; };

export async function headAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const [branch, device, name, size, rated, start, on, replaces] = ["branch", "device", "name", "size", "rated", "start", "installed_on", "replaces"].map((k) => str(f, k));
  if (!UUID.test(branch) || !UUID.test(device) || (replaces && !UUID.test(replaces))) return stay(p, "Periksa kembali isian.");
  if (name.length < 2 || name.length > 80) return stay(p, "Tulis nama kepala atau kartridnya, 2 sampai 80 huruf.", "name");
  const mm = size.replace(",", ".");
  if (mm && (!/^\d{1,3}(\.\d{1,2})?$/.test(mm) || Number(mm) <= 0 || Number(mm) > 100)) return stay(p, "Tulis ukuran dalam mm, misalnya 4,5.", "size");
  if (rated && (!WHOLE.test(rated) || Number(rated) < 1 || Number(rated) > 100_000_000)) return stay(p, "Tulis jumlah tembakan atau garis dengan angka.", "rated");
  if (start && (!WHOLE.test(start) || Number(start) > 100_000_000)) return stay(p, "Tulis angka yang sudah terpakai, atau kosongkan.", "start");
  if (!DATE.test(on)) return stay(p, "Pilih tanggal pasang.", "installed_on");
  return goodsRun(p, f, { ...at, ok: replaces ? "Kepala diganti. Hitungan yang lama tetap tersimpan." : "Kepala dipasang. Tembakan dihitung dari catatan sesi." }, (db, key) =>
    installHead(db, key, branch, { deviceId: device, name, serialNo: str(f, "serial"), sizeMm: mm, batchNo: str(f, "batch"), ratedShots: rated ? Number(rated) : undefined, startShots: start ? Number(start) : undefined, installedOn: on, replaces: replaces || undefined, reason: str(f, "reason") || undefined }));
}
export async function headOffAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const branch = str(f, "branch"), head = str(f, "head"), reason = reasonOf(f);
  if (!UUID.test(branch) || !UUID.test(head)) return stay(p, "Periksa kembali isian.");
  if (!reason) return stay(p, REASON.reason, "reason");
  return goodsRun(p, f, { ...at, ok: "Kepala dilepas. Riwayatnya tetap ada." }, (db, key) => removeHead(db, key, branch, head, reason));
}
export async function counterAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const [branch, head, machine, seen] = ["branch", "head", "machine", "seen"].map((k) => str(f, k)), reason = reasonOf(f);
  if (!UUID.test(branch) || !UUID.test(head) || !/^-?\d{1,10}$/.test(seen)) return stay(p, "Periksa kembali isian.");
  if (!WHOLE.test(machine)) return stay(p, REASON.machine, "machine");
  if (Number(machine) !== Number(seen) && !reason) return stay(p, REASON.counter_reason, "reason");
  return goodsRun(p, f, { ...at, ok: "Hitungan dicocokkan dengan mesin." }, (db, key) => readCounter(db, key, branch, { headId: head, machine: Number(machine), seen: Number(seen), reason }));
}
export async function repairNoteAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const [branch, entry, parts, expense] = ["branch", "entry", "parts", "expense"].map((k) => str(f, k)), x = f.get("file"), file = x instanceof File && x.size > 0 ? x : null;
  if (!UUID.test(branch) || !UUID.test(entry) || (expense && !UUID.test(expense))) return stay(p, "Periksa kembali isian.");
  if (parts && (parts.length < 2 || parts.length > 500)) return stay(p, "Tulis suku cadangnya, 2 sampai 500 huruf.", "parts");
  if (!parts && !expense && !file) return stay(p, REASON.repair_empty);
  if (file && file.size > 5_242_880) return stay(p, "Berkas lebih dari 5 MB. Pilih berkas yang lebih kecil.", "file");
  const content = file && Buffer.from(await file.arrayBuffer());
  return goodsRun(p, f, { ...at, ok: "Rincian perbaikan disimpan." }, (db, key) => noteRepair(db, key, branch, { entryId: entry, parts, expenseId: expense, file: file && content ? { name: file.name, content } : undefined }));
}
export async function tripAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const [branch, device, who, back] = ["branch", "device", "who", "back"].map((k) => str(f, k));
  if (!UUID.test(branch) || !UUID.test(device)) return stay(p, "Periksa kembali isian.");
  if (who.length < 2 || who.length > 120) return stay(p, "Tulis siapa yang membawa alatnya.", "who");
  if (back && !DATE.test(back)) return stay(p, REASON.until, "back");
  return goodsRun(p, f, { ...at, ok: ({ count }: { count: number }) => (count > 0 ? `Tercatat. ${count} janji memakai alat ini, lihat di Janji Terdampak.` : "Tercatat. Alat ini tidak bisa dibooking sampai kembali.") }, (db, key) =>
    sendToService(db, key, { branchId: branch, deviceId: device, who, back: back || null }));
}
export async function tripBackAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const branch = str(f, "branch"), trip = str(f, "trip");
  if (!UUID.test(branch) || !UUID.test(trip)) return stay(p, "Periksa kembali isian.");
  return goodsRun(p, f, { ...at, ok: "Alat sudah kembali dan bisa dibooking lagi." }, (db, key) => endOutage(db, key, trip, branch));
}
export async function moveAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const device = str(f, "device"), to = str(f, "to"), reason = reasonOf(f);
  if (!UUID.test(device)) return stay(p, "Periksa kembali isian.");
  if (!UUID.test(to)) return stay(p, REASON.to_branch, "to");
  if (!reason) return stay(p, REASON.reason, "reason");
  const s = await goodsRun(p, f, { ...at, ok: "Alat dipindahkan." }, (db, key) => moveDevice(db, key, { deviceId: device, toBranchId: to, reason }));
  if (s.ok) redirect(`/logbook/alat/${device}?baru=pindah`);
  return s;
}
