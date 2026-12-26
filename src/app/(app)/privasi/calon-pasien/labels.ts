// Permintaan Calon Pasien labels (ACCESS-12, -13, -30). A plain module: server pages, client forms and tests read it.
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { ContactKind, ContactState } from "../../../../modules/privacy/contacts/contacts";

export const CONTACTS = { label: "Permintaan Calon Pasien", href: "/privasi/calon-pasien" }; // one request: href/<id>
export const CONTACT_LIST = { label: "Permintaan Data", href: "/privasi/permintaan?dari=calon" };
export const OFFICERS = ["owner", "admin_pusat"] as const; // Admin Pusat only with the data-protection duty: the database decides
export const KIND: Record<ContactKind, string> = { erase: "Minta datanya dihapus", question: "Bertanya tentang datanya", expired: "Lewat masa simpan" };
export const STATE: Record<ContactState, { label: string; tone: StatusTone }> = {
  open: { label: "Belum dijawab", tone: "warning" },
  held: { label: "Ditunda", tone: "warning" },
  cleared: { label: "Data dihapus", tone: "success" },
  declined: { label: "Tidak dihapus", tone: "neutral" },
  answered: { label: "Sudah dijawab", tone: "success" },
};
export const METHOD: Record<string, string> = {
  message_from_number: "Pesan datang dari nomor itu sendiri", call_back: "Ditelepon balik ke nomor itu", in_person: "Orangnya datang ke klinik",
};
export const TOLD: Record<string, string> = { whatsapp: "WhatsApp", phone: "Telepon", in_person: "Langsung di klinik", letter: "Surat" };
export const HELD: Record<string, string> = { payment: "Ada pembayaran yang belum selesai", complaint: "Ada keluhan yang belum selesai", dispute: "Ada sengketa yang belum selesai" };
export const DECLINED: Record<string, string> = { not_owner: "Bukan pemilik nomor atau data ini", withdrawn: "Pemohon membatalkan permintaannya" };
export const REASON: Record<string, string> = { ...HELD, ...DECLINED };
export const SOURCE = { lead: "Lead", chat: "Chat WhatsApp" } as const;
// Why the data cannot be cleared now, and what helps.
export const BLOCKED: Record<"patient" | "complaint" | "processing", { reason: string; unblock: string }> = {
  patient: { reason: "Nomor ini milik pasien atau wali pasien, jadi datanya tidak dihapus di sini", unblock: "Catat permintaannya di Permintaan Data, lalu tutup permintaan ini dengan Tidak dihapus" },
  complaint: { reason: "Masih ada keluhan dari chat ini yang belum selesai", unblock: "Pilih Tunda, lalu hapus setelah keluhannya selesai" },
  processing: { reason: "Masih ada pesan nomor ini yang sedang masuk atau dikirim", unblock: "Coba lagi beberapa menit lagi" },
};
export const fmt = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))} WIB`;
export const count = (leads: number, chats: number, messages: number) => `${leads} lead, ${chats} chat, ${messages} pesan`;
