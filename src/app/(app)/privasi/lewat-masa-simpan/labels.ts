// Lewat Masa Simpan labels (ACCESS-12, -13; 0264). A plain module: the page, the form, the action and tests read it.
import type { DueContact } from "../../../../modules/privacy/contacts/contacts";

export const EXPIRED = { label: "Lewat Masa Simpan", href: "/privasi/lewat-masa-simpan" };
export const WAITS: Record<NonNullable<DueContact["blocked"]>, string> = {
  complaint: "Keluhan belum selesai", processing: "Pesan sedang diproses", asked: "Ada permintaan yang belum dijawab",
};
export const idOf = (r: DueContact) => (r.conversation_id ?? r.lead_id)!;
export const countOf = (r: DueContact) => [r.leads > 0 && `${r.leads} lead`, r.conversations > 0 && `${r.conversations} chat, ${r.messages} pesan`].filter(Boolean).join(", ");
export const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));
