// Pasien yang Hilang (PF-6): its words. CS makes no money figure of a patient, so its list has none.
import type { ReturnBy, Why } from "../../../../modules/reporting/lost";

export const TITLE = "Pasien yang Hilang";
export const PATH = "/laporan/pasien-hilang";
export const READERS = ["owner", "manager", "central_cs"] as const;
export const RETURN_READERS = ["owner", "manager"] as const;
export const WHY: Record<Why, string> = {
  has_task: "Sudah ada tindak lanjut", has_appointment: "Sudah punya janji", came_back: "Sudah datang lagi", stopped: "Minta tidak dihubungi",
  no_promo: "Tidak ada persetujuan promosi", just_called: "Baru dihubungi",
};
export const BY: Record<ReturnBy, { tab: string; column: string; same: string }> = {
  performer: { tab: "Dokter & Pelaksana", column: "Dokter atau pelaksana", same: "Kembali ke orang yang sama" },
  bc: { tab: "BC Pendamping", column: "BC pendamping", same: "Masih didampingi BC yang sama" },
  service: { tab: "Tindakan Pertama", column: "Tindakan pertama", same: "Mengulang tindakan yang sama" },
};
