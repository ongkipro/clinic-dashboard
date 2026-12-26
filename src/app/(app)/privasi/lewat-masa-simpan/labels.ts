// Lewat Masa Simpan labels (ACCESS-12, -13; 0264, 0334). A plain module: the page, the form, the action and tests read it.
import type { DueContact } from "../../../../modules/privacy/contacts/contacts";

export const EXPIRED = { label: "Lewat Masa Simpan", href: "/privasi/lewat-masa-simpan" };
// The researched proposal (q-privacy-8): no regulation names a number of months. The clinic's own data officer decides.
export const PROPOSED_MONTHS = 24;
export const WAITS: Record<NonNullable<DueContact["blocked"]>, string> = {
  complaint: "Keluhan belum selesai", processing: "Pesan sedang diproses", asked: "Ada permintaan yang belum dijawab",
};
export const NOTICE = { told: "Sudah dikabari", unreachable: "Tidak bisa dihubungi", keep: "Orangnya ingin data tetap disimpan" } as const;
export const NOTICE_CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", phone: "Telepon", in_person: "Langsung di klinik", letter: "Surat" };
export const idOf = (r: DueContact) => (r.conversation_id ?? r.lead_id)!;
export const countOf = (r: DueContact) => [r.leads > 0 && `${r.leads} lead`, r.conversations > 0 && `${r.conversations} chat, ${r.messages} pesan`].filter(Boolean).join(", ");
export const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));
export const time = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))} WIB`;
export const isOpen = (r: DueContact, now = Date.now()) => r.opens_at !== null && new Date(r.opens_at).getTime() <= now;
