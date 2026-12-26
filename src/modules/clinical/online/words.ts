// Cek Kondisi Online (VF-4, 0518): the words the patient page, the pages of the staff and their server code share. No secrets, no database.
export const RED = {
  sesak: "Sesak napas atau sulit menelan", bengkak: "Bengkak di wajah, bibir, atau kelopak mata yang bertambah", nyeri: "Nyeri hebat atau makin sakit",
  lihat: "Penglihatan kabur, ganda, atau gelap", pucat: "Kulit pucat, kebiruan, atau menghitam", demam: "Demam atau keluar nanah",
} as const;
export type Red = keyof typeof RED;
export const FEEL = { membaik: "Membaik", sama: "Sama saja", memburuk: "Makin parah" } as const;
export type Feel = keyof typeof FEEL;
export const OUTCOME = { lanjut: "Lanjutkan perawatan", ubah: "Ubah rutinitas", datang: "Datang ke klinik", keluhan: "Ditangani sebagai keluhan" } as const;
export type Outcome = keyof typeof OUTCOME;
/** Why the page does not offer the form now. */
export type Why = "off" | "unknown" | "age" | "waiting" | "week";
export type SentAnswer = { outcome: Outcome; reply: string; routine: string | null; meeting_url: string | null; meeting_at: string | null; at: string; by: string };
export type OnlineState = { why: Why | null; hours: number; sent: { id: string; at: string; timezone: string; complaint: string; red: boolean; called: boolean; photos: number; answers: SentAnswer[] }[] };
export type CheckInput = { keluhan: string; sejak: string; rasa: Feel; produk?: string; setuju: "ya" };
export type CheckRow = {
  id: string; at: string; due_at: string; timezone: string; late: boolean; red: boolean; call: boolean; called_at?: string; tries: number; last_try?: string; patient_id: string; patient_name: string; patient_mrn: string;
  phone?: string; answered_at?: string; answered_by?: string; complaint?: string; outcome?: Outcome;
};
export type OnlineCheck = {
  id: string; at: string; due_at: string; timezone: string; late: boolean; answers: Omit<CheckInput, "setuju">; red: Red[]; called_at: string | null; answered_at: string | null;
  patient_id: string; patient_name: string; patient_mrn: string; birth_date: string; phone: string | null; photos: string[];
  calls: { at: string; reached: boolean; note: string | null; by: string; role: string }[];
  replies: (SentAnswer & { version: number; note: string | null; complaint_id: string | null; hash: string })[];
};
export type CheckHistory = { id: string; at: string; timezone: string; branch: string; here: boolean; answered_at: string | null; complaint: string | null; red: boolean; reply: string | null; outcome: Outcome | null; by: string | null };
