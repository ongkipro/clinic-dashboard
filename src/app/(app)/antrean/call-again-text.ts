// The question when somebody else called this number a moment ago (0673, RAM-05), for Antrean and Antrean Dokter.
import type { Answer } from "../pemeriksaan/action-context";

/** `again`: the room the question names; "Ya, Panggil" posts it. */
export type CallAnswer = Answer & { again?: string };
export type Call = { number: string; room: string | null; by: string | null; at: string | null };
export const calledText = (c: Omit<Call, "number">) => `Dipanggil ke ${c.room}${c.by ? ` oleh ${c.by}` : ""}${c.at ? `, ${c.at}` : ""}`;
/** Nothing when the call could not be read again: the plain refusal stays. */
export const calledMeanwhile = (c: Call | null | undefined, to: { id: string; name: string } | undefined): Pick<CallAnswer, "error" | "again"> =>
  !c?.room || !to ? {} : { error: `${c.number} sudah dipanggil ke ${c.room}${c.by ? ` oleh ${c.by}` : ""}${c.at ? ` pukul ${c.at}` : ""}. Panggil ke ${to.name}?`, again: to.id };
