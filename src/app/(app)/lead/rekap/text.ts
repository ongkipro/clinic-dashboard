// The counts of Rekap Hari Ini in the order of the work, and the same as plain text for a chat.
import type { LeadRecap } from "../../../../modules/crm/leads/leads";

export const COUNTS = [
  ["created", "Lead baru"], ["contacted", "Dihubungi"], ["answered", "Dijawab"], ["no_answer", "Tidak merespons"], ["call_again", "Minta dihubungi lagi"],
  ["booked", "Booking"], ["arrived", "Datang"], ["converted", "Bayar"], ["lost", "Hilang"],
] as const;

export const recapText = (r: LeadRecap, day: string) =>
  [`Rekap lead ${day}${r.branch_name ? `, ${r.branch_name}` : ""}`, ...r.people.map((p) => [p.name, ...COUNTS.map(([k, label]) => `${label}: ${p[k]}`)].join("\n"))].join("\n\n");
