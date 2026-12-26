// Words and rules of Gangguan & Pengumuman (0399), for the console and the line in the clinic app. Pure: no database, safe in the browser.
export const NOTICE_KINDS = ["incident", "maintenance", "announcement"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
export type NoticeState = "draft" | "investigating" | "identified" | "monitoring" | "scheduled" | "running" | "published" | "done" | "withdrawn";
type Tone = "success" | "warning" | "danger" | "neutral";

export const KIND_LABEL: Record<NoticeKind, string> = { incident: "Gangguan", maintenance: "Pemeliharaan", announcement: "Pengumuman" };
export const KIND_HELP: Record<NoticeKind, string> = {
  incident: "Ada yang tidak berjalan sekarang. Tampil di klinik sampai Anda menutupnya.",
  maintenance: "Pekerjaan terjadwal. Tampil sejak diterbitkan sampai waktu selesainya.",
  announcement: "Kabar untuk klinik. Tampil dari waktu mulai sampai waktu selesainya.",
};
export const STATE: Record<NoticeState, { label: string; tone: Tone }> = {
  draft: { label: "Draf", tone: "neutral" },
  investigating: { label: "Diperiksa", tone: "danger" },
  identified: { label: "Penyebab diketahui", tone: "warning" },
  monitoring: { label: "Dipantau", tone: "warning" },
  scheduled: { label: "Dijadwalkan", tone: "neutral" },
  running: { label: "Berjalan", tone: "warning" },
  published: { label: "Tampil", tone: "success" },
  done: { label: "Selesai", tone: "success" },
  withdrawn: { label: "Ditarik", tone: "neutral" },
};
/** The states a notice of this kind passes while it is open, in order; the first one is where it is published. */
export const OPEN_STATES: Record<NoticeKind, NoticeState[]> = {
  incident: ["investigating", "identified", "monitoring"], maintenance: ["scheduled", "running"], announcement: ["published"],
};
export const PART_LABEL: Record<string, string> = {
  app: "Seluruh aplikasi", sign_in: "Masuk", payment: "Pembayaran", whatsapp: "WhatsApp", satusehat: "SATUSEHAT", booking: "Booking online", report: "Laporan", print: "Cetak",
};
export const PARTS = Object.keys(PART_LABEL);
export const TOLD_HOW: Record<string, string> = { whatsapp: "WhatsApp", telepon: "Telepon", email: "Email", surat: "Surat" };

/** Our own limit to tell the clinic, and the clinic's limit to tell people and the authority (UU 27/2022 Pasal 46 ayat 1), in hours from the moment KlinikMu knew. */
export const TELL_CLINIC_HOURS = 24;
export const CLINIC_LIMIT_HOURS = 72;
export const deadline = (knownAt: string, hours: number) => new Date(Date.parse(knownAt) + hours * 3_600_000);
/** "sisa 5 jam", "lewat 2 hari": in days from two days on. */
export function timeLeft(until: Date, now: Date): { late: boolean; text: string } {
  const min = Math.floor(Math.abs(until.getTime() - now.getTime()) / 60_000), late = until.getTime() < now.getTime();
  const amount = min >= 2880 ? `${Math.floor(min / 1440)} hari` : min >= 60 ? `${Math.floor(min / 60)} jam` : `${min} menit`;
  return { late, text: `${late ? "lewat" : "sisa"} ${amount}` };
}
