// The counts of Rekap Hari Ini in the order of the work, and the same as plain text for a chat.
import type { LeadRecap } from "../../../../modules/crm/leads/leads";

export const COUNTS = [
  ["created", "Lead baru"], ["contacted", "Dihubungi"], ["answered", "Dijawab"], ["no_answer", "Tidak merespons"], ["call_again", "Minta dihubungi lagi"],
  ["booked", "Booking"], ["arrived", "Datang"], ["converted", "Bayar"], ["lost", "Hilang"],
] as const;

// CS and BC always have their own row, so "no rows" alone never says that nothing was done.
export const noWork = (r: LeadRecap) => r.people.every((p) => COUNTS.every(([k]) => p[k] === 0));

export const recapText = (r: LeadRecap, day: string) =>
  [`Rekap lead ${day}${r.branch_name ? `, ${r.branch_name}` : ""}`, ...r.people.map((p) => [p.name, ...COUNTS.map(([k, label]) => `${label}: ${p[k]}`)].join("\n"))].join("\n\n");
