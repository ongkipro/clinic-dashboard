// Otomasi, Pengingat & Aftercare (UX-55; T-097): copy and codes.
// The four parts of the page (?bagian=); the first is the default.
export const PARTS = [["skenario", "Skenario"], ["pengingat", "Pengingat Cabang"], ["aftercare", "Teks Aftercare"], ["log", "Log Pesan"]] as const;
// [key, label, unit helper]: every day value says what it counts from (one helper pattern).
export const SCENARIOS: [string, string, string][] = [
  ["pengingat", "Pengingat janji", "hari sebelum janji"],
  ["aftercare", "Aftercare", "hari setelah kunjungan"],
  ["kepuasan", "Survei kunjungan", "hari setelah kunjungan"],
  ["belum_jadwal", "Kontrol yang diminta dokter", "hari setelah kunjungan"],
  ["rencana", "Rencana perawatan yang belum dipilih", "hari setelah kunjungan"],
  ["isi_ulang", "Isi ulang kosmetik", "hari sebelum perkiraan habis"],
];
export const SCENARIO_LABEL: Record<string, string> = Object.fromEntries([...SCENARIOS.map(([k, l]) => [k, l]), ["ulang_tahun", "Ucapan ulang tahun"], ["ulasan", "Ajakan ulasan"], ["janji_baru", "Konfirmasi janji baru"]]);
// P27 (rulebook 188): care or promo, and the WhatsApp template each one uses (the names automation_scan_tenant looks for).
export const HELP: Record<string, string> = {
  pengingat: "Tambahan yang lebih awal. Pengingat sehari sebelum dan pada hari janji diatur di Pengingat Cabang. Isi 2 hari atau lebih, supaya pasien tidak menerima dua pesan sehari sebelum janji.",
  kepuasan: "Menyebut tanggal kunjungan dan cabang. Berhenti bila pasien menolak pesan.",
  belum_jadwal: "Hanya bila dokter meminta kontrol dan janjinya belum dibuat.",
  rencana: "Promo.", isi_ulang: "Promo. Hanya untuk kosmetik yang lama pakainya sudah diisi di Master Item, bukan obat atau alat.", ulang_tahun: "Promo.",
};
export const TEMPLATES: [string, string, string][] = [
  ["janji_baru", "Perawatan", "konfirmasi_janji"],
  ["pengingat", "Perawatan", "pengingat_janji"], ["aftercare", "Perawatan", "tindak_lanjut_perawatan"], ["kepuasan", "Perawatan", "survei_kunjungan"],
  ["belum_jadwal", "Perawatan", "kontrol_dokter"], ["rencana", "Promo", "rencana_perawatan"], ["isi_ulang", "Promo", "isi_ulang_produk"],
  ["ulang_tahun", "Promo", "sapaan_ulang_tahun"], ["ulasan", "Promo", "ajakan_ulasan"],
];
// what outbound_params fills in, in this order
const NAME_PLACE = "{{1}} nama pasien, {{2}} cabang";
export const FIELDS: Record<string, string> = {
  janji_baru: "{{1}} nama pasien, {{2}} klinik, cabang, hari dan jam janji", pengingat: "{{1}} nama pasien, {{2}} klinik, cabang, hari dan jam janji", aftercare: `${NAME_PLACE}, {{3}} tanggal kunjungan`, kepuasan: `${NAME_PLACE}, {{3}} tanggal kunjungan`,
  belum_jadwal: `${NAME_PLACE}, {{3}} tanggal kunjungan`, rencana: NAME_PLACE, isi_ulang: NAME_PLACE, ulang_tahun: NAME_PLACE, ulasan: NAME_PLACE,
};
export const ONE_FIELD = "Bila templat promo hanya punya satu isian, {{1}} berisi cabang, bukan nama pasien.";
/** A template text as a person reads it: "Halo [nama pasien]" for "Halo {{1}}", with the order of FIELDS. */
export function inWords(scenario: string, body: string): string {
  const names = new Map((FIELDS[scenario] ?? "").split(/, (?=\{\{)/).map((x) => [x.slice(0, 5), x.slice(6)]));
  if (new Set(body.match(/\{\{\d+\}\}/g)).size < 2 && TEMPLATES.some(([k, kind]) => k === scenario && kind === "Promo")) names.set("{{1}}", "cabang"); // ONE_FIELD
  return body.replace(/\{\{\d\}\}/g, (m) => (names.has(m) ? `[${names.get(m)}]` : m));
}
export const WAITS_LOCKED = "Kirim pesan WhatsApp belum aktif, tetapi aturannya sudah tersimpan. Pesan promo juga menunggu dokumen persetujuan promo klinik disetujui.";
export const LOCKED = "Kirim promo masih dikunci sampai dokumen persetujuan promo klinik disetujui. Skenario promo belum membuat pesan. Pesan perawatan tetap berjalan.";
export const STATE_FILTERS: [string, string][] = [["all", "Semua"], ["queued", "Antre"], ["sent", "Terkirim"], ["capped", "Batas tercapai"], ["skipped", "Dilewati"], ["failed", "Gagal"], ["unknown", "Belum pasti"]];
export const DELIVERY: Record<string, { label: string; tone: "neutral" | "success" | "warning" | "danger" }> = {
  queued: { label: "Antre", tone: "neutral" }, sending: { label: "Mengirim", tone: "neutral" }, sent: { label: "Terkirim", tone: "success" },
  failed: { label: "Gagal", tone: "danger" }, skipped: { label: "Dilewati", tone: "warning" },
  // no answer for 15 minutes: it may have been sent, so it is never sent again by itself (DEC-106, 0193)
  unknown: { label: "Belum pasti terkirim", tone: "warning" },
};
export const UNKNOWN_HELP = "Belum pasti terkirim: WhatsApp tidak menjawab. Pesan mungkin sudah terkirim dan tidak dikirim ulang otomatis. Cek percakapan pasien.";
export const SKIP: Record<string, string> = {
  cap_horizon_exceeded: "Batas pesan per pasien tercapai selama 7 hari",
  no_consent: "Pasien tidak dapat menerima promo",
  patient_phone_required: "Nomor telepon pasien belum ada",
  number_not_sending: "Nomor WhatsApp klinik belum dapat mengirim",
  template_not_usable: "Templat belum disetujui",
  template_missing: "Templat belum ada",
  // skipped when the queued message was about to go out (0193)
  appointment_closed: "Janji sudah dibatalkan, dipindah atau lewat",
  consent_withdrawn: "Persetujuan pemasaran sudah ditarik",
  patient_merged: "Data pasien sudah digabung",
  template_withdrawn: "Templat tidak lagi disetujui",
  campaign_locked: "Kirim promo masih dikunci",
  patient_stopped: "Pasien menolak pesan",
  too_late: "Sudah lewat lebih dari 3 hari",
  bill_settled: "Tagihan sudah dibayar atau dibatalkan",
};
export const CAPPED = "Batas pesan per pasien tercapai";
export const AFTERCARE_PENDING = "Teks aftercare belum direview klinis";
export const day = (d: string | null) => (d ? new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)) : "-");
