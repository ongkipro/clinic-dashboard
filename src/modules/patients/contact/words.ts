// Words of the wishes and contacts of a patient (FF-6). Pure: pages, client forms and the copy of the record use them.
export type Reminder = "whatsapp" | "phone" | "none";
export type Wish = { id: string; staff_id: string | null; staff: string | null; closed_room: boolean; no_calls: boolean; reminder: Reminder; special: boolean; note: string | null; at: string; by: string };
export type LastContact = { at: string; channel: string | null; result: string; next_on: string | null; by: string | null };
export type HistoryRow = { at: string; kind: "contact" | "message" | "task" | "complaint" | "survey" | "lead"; what: string | null; channel: string | null; result: string | null; on: string | null; note: string | null; by: string | null; branch: string | null };

export const REMINDER: Record<Reminder, string> = { whatsapp: "WhatsApp", phone: "Telepon", none: "Tidak perlu" };
export const CONTACT_CHANNEL: Record<string, string> = { phone: "Telepon", whatsapp: "WhatsApp", in_person: "Bertemu langsung" };
export const CONTACT_RESULT: Record<string, string> = { dijawab: "Dijawab", tidak_merespons: "Tidak merespons", minta_dihubungi_lagi: "Minta dihubungi lagi", terkirim: "Terkirim" };

/** What whoever serves her has to know, shortest first; "Tamu khusus" is a badge of its own. `calls`: only where somebody is about to reach her. */
export const wishParts = (w: Wish | null | undefined, o: { calls?: boolean } = {}): string[] => !w ? [] : [
  w.staff && `Biasanya dengan ${w.staff}`, w.closed_room && "Minta ruang tertutup",
  ...(o.calls === false ? [] : [w.no_calls && "Jangan ditelepon", w.reminder === "phone" && "Pengingat lewat telepon", w.reminder === "none" && "Tidak perlu diingatkan"]),
  w.note,
].filter((x): x is string => Boolean(x));

/** "Terakhir dihubungi 24 Des, 14.05 oleh Rina: tidak merespons". */
export const lastText = (c: LastContact | undefined, at: (iso: string) => string): string => !c ? ""
  : `Terakhir dihubungi ${at(c.at)}${c.by ? ` oleh ${c.by}` : ""}: ${(CONTACT_RESULT[c.result] ?? c.result).toLowerCase()}`;
