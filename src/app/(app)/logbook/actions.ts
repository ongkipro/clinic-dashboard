"use server";
// Logbook actions (UX-9 ▸ Logbook, PR-82; T-068): Catat (sterilization, calibration / maintenance, B3 waste) and the
// manager's Jadwal (interval and next due date). Each refuses a form rendered in another context first (HYG-009 B2-1),
// carries the form's idempotency key (rotated after every answer: n), and lets the database decide authority.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { parseWholeId } from "../../../modules/import/sheet";
import { setKitList, setPlace } from "../../../modules/safety/registers";
import { recordEntry, setSchedule, type DeviceResult, type EntryInput, type SterilizationMethod, type WasteCategory } from "../../../modules/safety/safety";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { nAfter } from "../kasir/retry";
import { METHOD, parseTenths, PLACE_KIND, RESULT, SLOT, STORAGE, WASTE } from "./labels";

export type LogFormState = { error?: string; ok?: string; n?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat mencatat di logbook cabang ini.",
  ERR_NOT_FOUND: "Alat atau ruang tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mencatat logbook.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const REASON: Record<string, string> = {
  performed_on: "Tanggal tidak boleh di masa depan atau lebih dari setahun lalu.",
  interval_days: "Interval 1–1825 hari.",
  quantity_grams: "Jumlah dalam gram, 1 sampai 100.000.000.",
  items: "Tulis alat atau set yang disterilkan.",
  performer_name: "Tulis nama teknisi atau vendor.",
  handler_name: "Tulis nama pengangkut berizin.",
  handover_ref: "Tulis nomor bukti serah (manifes).",
  // 0227
  entry_corrected: "Catatan ini sudah dikoreksi. Muat ulang halaman lalu koreksi catatan yang terbaru.",
  waste_closed: "Ada limbah yang sudah diserahkan atau berbeda kategori. Muat ulang halaman lalu pilih lagi.",
  waste_handed_over: "Limbah ini sudah diserahkan, jadi catatannya tidak dapat dikoreksi.",
  note: "Tulis alasannya, paling sedikit 3 huruf.",
  temperature: "Suhu sekarang harus berada di antara suhu paling rendah dan paling tinggi.",
  limits: "Isi paling sedikit satu batas. Batas bawah harus lebih rendah dari batas atas.",
  place_name: "Nama tempat ini sudah dipakai di cabang ini.",
  place: "Tulis nama tempatnya.",
  contents: "Tulis isi kit darurat.",
  name: "Tulis nama tempatnya.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const next = (p: LogFormState, s: LogFormState): LogFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// The key rule of HYG-AUDIT-95: a refusal before the database and an unknown outcome keep n, so the same key is sent again; an answer moves it.
const stay = (p: LogFormState, error: string): LogFormState => ({ error, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("logbook: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function run(p: LogFormState, f: FormData, ok: string, fn: (db: Db, key: string, branch: string) => Promise<unknown>): Promise<LogFormState> {
  const key = str(f, "key");
  const branch = str(f, "branch");
  if (!UUID.test(key) || !UUID.test(branch)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key, branch));
  } catch (e) {
    return { error: message(e), n: nAfter(p, e) };
  }
  revalidatePath("/logbook");
  return next(p, { ok });
}
const opt = (f: FormData, k: string) => str(f, k) || undefined;

export async function entryAction(p: LogFormState, f: FormData): Promise<LogFormState> {
  const kind = str(f, "kind");
  const performedOn = str(f, "performed_on");
  if (!DATE.test(performedOn)) return stay(p, "Pilih tanggal.");
  let e: EntryInput;
  if (kind === "sterilization") {
    const method = str(f, "method");
    const passed = str(f, "passed");
    if (!(method in METHOD)) return stay(p, "Pilih metode sterilisasi.");
    if (passed !== "yes" && passed !== "no") return stay(p, "Pilih hasil indikator.");
    if (str(f, "items").length < 2) return stay(p, REASON.items);
    const dev = str(f, "device");
    const room = str(f, "room");
    e = { kind, performedOn, method: method as SterilizationMethod, items: str(f, "items"), passed: passed === "yes", cycleNo: opt(f, "cycle_no"),
      deviceId: UUID.test(dev) ? dev : undefined, roomId: UUID.test(room) ? room : undefined, note: opt(f, "note") };
  } else if (kind === "calibration" || kind === "maintenance") {
    const dev = str(f, "device");
    const result = str(f, "result");
    if (!UUID.test(dev)) return stay(p, "Pilih alat.");
    if (!(result in RESULT)) return stay(p, "Pilih hasil.");
    if (str(f, "performer_name").length < 2) return stay(p, REASON.performer_name);
    e = { kind, performedOn, deviceId: dev, result: result as DeviceResult, performerName: str(f, "performer_name"), certificateNo: opt(f, "certificate_no"), note: opt(f, "note") };
  } else if (kind === "b3_waste") {
    const cat = str(f, "waste_category");
    const g = parseWholeId(str(f, "quantity_grams"), 100_000_000); // DEC-192: "1.5" / "1.00" refused, never read as 15 / 100
    if (!(cat in WASTE)) return stay(p, "Pilih kategori limbah.");
    if (g === null || g < 1) return stay(p, REASON.quantity_grams);
    if (str(f, "handler_name").length < 2) return stay(p, REASON.handler_name);
    if (!str(f, "handover_ref")) return stay(p, REASON.handover_ref);
    e = { kind, performedOn, wasteCategory: cat as WasteCategory, quantityGrams: g, handlerName: str(f, "handler_name"), handoverRef: str(f, "handover_ref"), note: opt(f, "note"),
      closes: f.getAll("closes").filter((x): x is string => typeof x === "string" && UUID.test(x)) };
  } else if (kind === "waste_stored") {
    const cat = str(f, "waste_category");
    const storage = str(f, "storage");
    const g = parseWholeId(str(f, "quantity_grams"), 100_000_000);
    if (!(cat in WASTE)) return stay(p, "Pilih kategori limbah.");
    if (!(storage in STORAGE)) return stay(p, "Pilih cara menyimpan.");
    if (g === null || g < 1) return stay(p, REASON.quantity_grams);
    e = { kind, performedOn, wasteCategory: cat as WasteCategory, quantityGrams: g, storage: storage as "normal" | "frozen", note: opt(f, "note") };
  } else if (kind === "emergency_kit") {
    const event = str(f, "event");
    const yn = (k: string) => (str(f, k) === "yes" ? true : str(f, k) === "no" ? false : null);
    if (event === "check") {
      const [complete, sealed, expiry] = [yn("complete"), yn("sealed"), str(f, "nearest_expiry")];
      if (complete === null || sealed === null) return stay(p, "Pilih apakah isi kit lengkap dan segelnya utuh.");
      if (!complete && str(f, "items").length < 2) return stay(p, "Tulis isi kit yang kurang.");
      if (expiry && !DATE.test(expiry)) return stay(p, "Pilih tanggal kedaluwarsa terdekat.");
      e = { kind, event, performedOn, complete, sealed, nearestExpiry: expiry || undefined, items: opt(f, "items"), note: opt(f, "note") };
    } else if (event === "opened") {
      const patient = str(f, "patient");
      if (str(f, "items").length < 2) return stay(p, "Tulis apa yang dipakai dari kit.");
      e = { kind, event, performedOn, items: str(f, "items"), patientId: UUID.test(patient) ? patient : undefined, note: opt(f, "note") };
    } else if (event === "decision") {
      const go = yn("continue");
      if (go === null) return stay(p, "Pilih apakah tindakan hari ini tetap berjalan.");
      if (str(f, "note").length < 3) return stay(p, REASON.note);
      e = { kind, event, performedOn, continue: go, note: str(f, "note") };
    } else return stay(p, COPY.ERR_INVALID_INPUT);
  } else if (kind === "temperature") {
    const [place, slot] = [str(f, "place"), str(f, "slot")];
    const [low, high, now] = ["low", "high", "now"].map((k) => parseTenths(str(f, k)));
    if (!UUID.test(place)) return stay(p, "Pilih tempat penyimpanan.");
    if (!(slot in SLOT)) return stay(p, "Pilih pagi atau sore.");
    if (low === null || high === null || now === null) return stay(p, "Tulis suhu dengan angka, paling banyak satu angka di belakang koma. Contoh: 4,5.");
    if (low > now || now > high) return stay(p, REASON.temperature);
    e = { kind, performedOn, placeId: place, slot: slot as "morning" | "evening", low, high, now, note: opt(f, "note") };
  } else return stay(p, COPY.ERR_INVALID_INPUT);
  // Koreksi: a new entry that names the one it corrects (the database checks same kind and branch); never an edit.
  const corrects = str(f, "corrects");
  if (corrects && !UUID.test(corrects)) return stay(p, COPY.ERR_INVALID_INPUT);
  if (corrects) e = { ...e, corrects };
  return run(p, f, corrects ? "Koreksi disimpan. Catatan lama tetap tersimpan dan ditandai Dikoreksi." : "Catatan disimpan.", (db, key, branch) => recordEntry(db, key, branch, e));
}

export async function scheduleAction(p: LogFormState, f: FormData): Promise<LogFormState> {
  const dev = str(f, "device");
  const kind = str(f, "kind");
  const days = str(f, "interval_days");
  const due = str(f, "next_due_on");
  if (!UUID.test(dev) || (kind !== "calibration" && kind !== "maintenance")) return stay(p, COPY.ERR_INVALID_INPUT);
  if (!/^\d{1,4}$/.test(days) || Number(days) < 1 || Number(days) > 1825) return stay(p, REASON.interval_days);
  if (!DATE.test(due)) return stay(p, "Pilih tanggal jatuh tempo berikutnya.");
  return run(p, f, "Jadwal disimpan.", (db, key, branch) =>
    setSchedule(db, key, branch, { deviceId: dev, kind, intervalDays: Number(days), nextDueOn: due, active: str(f, "existing") === "1" ? f.get("active") === "on" : true })); // an unchecked box is absent (review e891e890 P1-3)
}

// The list of the emergency kit (facility head or pharmacist); a change is a new list, the old one stays.
export async function kitListAction(p: LogFormState, f: FormData): Promise<LogFormState> {
  if (str(f, "place").length < 2) return stay(p, "Tulis tempat kit disimpan.");
  if (str(f, "contents").length < 3) return stay(p, REASON.contents);
  return run(p, f, "Daftar isi kit disimpan.", (db, key, branch) => setKitList(db, key, branch, { place: str(f, "place"), contents: str(f, "contents") }));
}
// A place whose temperature is read, with its limits (pharmacist or facility head).
export async function placeAction(p: LogFormState, f: FormData): Promise<LogFormState> {
  const [id, kind] = [str(f, "id"), str(f, "place_kind")];
  if ((id && !UUID.test(id)) || !(kind in PLACE_KIND)) return stay(p, COPY.ERR_INVALID_INPUT);
  if (str(f, "name").length < 2) return stay(p, REASON.name);
  const [low, high] = ["low", "high"].map((k) => (str(f, k) ? parseTenths(str(f, k)) : undefined));
  if (low === null || high === null) return stay(p, "Tulis batas suhu dengan angka. Contoh: 2 atau 7,5.");
  if ((low === undefined && high === undefined) || (low !== undefined && high !== undefined && low >= high)) return stay(p, REASON.limits);
  return run(p, f, id ? "Tempat penyimpanan diubah." : "Tempat penyimpanan ditambahkan.", (db, key, branch) =>
    setPlace(db, key, branch, { ...(id ? { id, active: f.get("active") === "on" } : {}), name: str(f, "name"), kind: kind as "fridge" | "room" | "freezer", low, high }));
}
