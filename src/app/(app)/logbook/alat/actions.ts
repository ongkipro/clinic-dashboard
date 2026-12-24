"use server";
// Kartu Alat actions (migration 0367): Laporkan Alat Bermasalah, Sudah Bisa Dipakai and Ubah Kartu. Each refuses a form rendered in another context first
// (HYG-009 B2-1), carries the form's idempotency key (rotated after an answer: n) and lets the database decide authority.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { closeDeviceReports, reportDevice, saveDeviceCard } from "../../../../modules/safety/devices";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";

export type DeviceState = { error?: string; ok?: string; n?: number; fields?: Record<string, string> };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah alat di cabang ini.",
  ERR_NOT_FOUND: "Alat tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka atau layanannya sedang dihentikan. Hubungi Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const REASON: Record<string, string> = {
  problem: "Tulis masalahnya, 3 sampai 500 huruf.",
  usable: "Pilih apakah alat masih bisa dipakai.",
  repaired_by: "Tulis siapa yang memperbaiki, paling sedikit 2 huruf.",
  note: "Tulis catatan paling sedikit 3 huruf, atau kosongkan.",
  device_inactive: "Alat ini sudah nonaktif di Pengaturan, jadi tidak perlu dilaporkan.",
  reports_changed: "Ada laporan baru untuk alat ini. Muat ulang halaman dan baca dulu.",
  nothing_open: "Tidak ada laporan terbuka untuk alat ini. Muat ulang halaman.",
  card_changed: "Kartu ini baru saja diubah orang lain. Muat ulang halaman.",
  bought_on: "Tanggal beli tidak boleh di masa depan.",
  warranty_until: "Garansi tidak boleh berakhir sebelum tanggal beli.",
  technician_phone: "Tulis nomor telepon dengan angka, 6 sampai 20 karakter.",
  technician_name: "Tulis nama teknisi paling sedikit 2 huruf.",
};
const next = (p: DeviceState, s: DeviceState): DeviceState => ({ ...s, n: (p.n ?? 0) + 1 });
// A refusal before the database and an unknown outcome keep n, so the same key is sent again (HYG-AUDIT-95).
const stay = (p: DeviceState, error: string, field?: string): DeviceState => ({ error, n: p.n ?? 0, ...(field ? { fields: { [field]: error } } : {}) });
const refusal = (e: unknown): DeviceState => {
  if (e instanceof GoLiveBlockedError) return { error: "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu." };
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    const error = REASON[r] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
    return { error, ...(e.code === "ERR_INVALID_INPUT" && REASON[r] ? { fields: { [r]: error } } : {}) };
  }
  return { error: unsure("logbook/alat", e) };
};
async function run(p: DeviceState, f: FormData, ok: string, fn: (db: Db, key: string, branch: string) => Promise<unknown>, go?: string): Promise<DeviceState> {
  const [key, branch] = [str(f, "key"), str(f, "branch")];
  if (!UUID.test(key) || !UUID.test(branch)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key, branch));
  } catch (e) {
    return { ...refusal(e), n: nAfter(p, e) };
  }
  revalidatePath("/logbook", "layout");
  if (go) redirect(go);
  return next(p, { ok });
}

export async function reportAction(p: DeviceState, f: FormData): Promise<DeviceState> {
  const [device, usable, problem] = [str(f, "device"), str(f, "usable"), str(f, "problem")];
  if (!UUID.test(device)) return stay(p, "Pilih alat.", "device");
  if (usable !== "yes" && usable !== "no") return stay(p, REASON.usable, "usable");
  if (problem.length < 3 || problem.length > 500) return stay(p, REASON.problem, "problem");
  return run(p, f, "Laporan disimpan.", (db, key, branch) => reportDevice(db, key, branch, { deviceId: device, usable: usable === "yes", problem }), `/logbook/alat/${device}?baru=lapor`);
}
export async function repairAction(p: DeviceState, f: FormData): Promise<DeviceState> {
  const [device, by, note, result] = [str(f, "device"), str(f, "repaired_by"), str(f, "note"), str(f, "result")];
  if (!UUID.test(device)) return stay(p, COPY.ERR_INVALID_INPUT);
  if (by.length < 2 || by.length > 120) return stay(p, REASON.repaired_by, "repaired_by");
  if (result !== "ok" && result !== "adjusted") return stay(p, "Pilih hasilnya.", "result");
  if (note && note.length < 3) return stay(p, REASON.note, "note");
  const seen = f.getAll("seen").filter((x): x is string => typeof x === "string" && UUID.test(x));
  return run(p, f, "Alat bisa dipakai lagi. Perbaikannya tercatat di logbook.", (db, key, branch) =>
    closeDeviceReports(db, key, branch, { deviceId: device, seen, repairedBy: by, adjusted: result === "adjusted", note: note || undefined }));
}
export async function cardAction(p: DeviceState, f: FormData): Promise<DeviceState> {
  const [device, version, bought, until, phone, name] = ["device", "version", "bought_on", "warranty_until", "technician_phone", "technician_name"].map((k) => str(f, k));
  if (!UUID.test(device) || !/^\d{1,6}$/.test(version)) return stay(p, COPY.ERR_INVALID_INPUT);
  if (bought && !DATE.test(bought)) return stay(p, "Pilih tanggal beli.", "bought_on");
  if (until && !DATE.test(until)) return stay(p, "Pilih tanggal akhir garansi.", "warranty_until");
  if (bought && until && until < bought) return stay(p, REASON.warranty_until, "warranty_until");
  if (name && name.length < 2) return stay(p, REASON.technician_name, "technician_name");
  if (phone && !/^\+?[0-9][0-9 -]{5,19}$/.test(phone)) return stay(p, REASON.technician_phone, "technician_phone");
  return run(p, f, "Kartu alat disimpan.", (db, key, branch) => saveDeviceCard(db, key, branch, {
    deviceId: device, version: Number(version), serialNo: str(f, "serial_no") || undefined, permitNo: str(f, "permit_no") || undefined, boughtOn: bought || undefined, warrantyUntil: until || undefined,
    technicianName: name || undefined, technicianPhone: phone || undefined,
  }));
}
