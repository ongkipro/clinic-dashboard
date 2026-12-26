// Words of Jadwalkan Rangkaian (FF-8). Pure.
export const WEEKDAYS: [string, string][] = [["1", "Senin"], ["2", "Selasa"], ["3", "Rabu"], ["4", "Kamis"], ["5", "Jumat"], ["6", "Sabtu"], ["0", "Minggu"]];
/** 08:00 to 20:30, every half hour. */
export const HOURS = Array.from({ length: 26 }, (_, i) => `${String(8 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
export const DEFAULT_GAP = 30; // days, when the clinic confirmed no interval for the service (as in Belum Dijadwalkan)

/** The dates for the patient's own chat: no service, no price. */
export const courseText = (name: string, branch: string, days: string[]) =>
  [`Halo ${name}, ini jadwal kunjungan Anda di ${branch}:`, ...days.map((d, i) => `${i + 1}. ${d}`), "Bila ada yang perlu diubah, balas pesan ini."].join("\n");
