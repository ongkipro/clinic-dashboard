// The words of a patient's source and of the booking link channels; no server code, so forms may import it.
export const PATIENT_SOURCES = ["whatsapp", "walk_in", "phone", "instagram", "tiktok", "google", "website", "referral", "ads", "influencer", "other"] as const;
export type PatientSource = (typeof PATIENT_SOURCES)[number];
export const isPatientSource = (v: string): v is PatientSource => (PATIENT_SOURCES as readonly string[]).includes(v);
export const SOURCE_WRITERS: readonly string[] = ["fo_cashier", "central_cs"];
export const PATIENT_SOURCE: Record<PatientSource, string> = {
  instagram: "Instagram", tiktok: "TikTok", google: "Google", website: "Situs web", whatsapp: "WhatsApp", phone: "Telepon", walk_in: "Datang langsung",
  referral: "Rujukan", ads: "Iklan", influencer: "Influencer", other: "Lainnya",
};
// ?sumber= of the public booking page: a closed list, never a click ID (booking/model.ts normalizeSourceHint).
export const LINK_CHANNELS = ["web", "instagram", "tiktok", "google", "iklan"] as const;
export const CHANNEL_LABEL: Record<(typeof LINK_CHANNELS)[number], string> = { web: "Situs klinik sendiri", instagram: "Instagram", tiktok: "TikTok", google: "Google", iklan: "Iklan" };
