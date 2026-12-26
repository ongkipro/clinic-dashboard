// The wishes of one patient, and who spoke to her last, as one line for the pages of others: the room, a call to make (FF-6). Nothing when there is nothing.
import "server-only";
import { StatusBadge } from "../../../components/ui/status-badge";
import { aboutPatients } from "../../../modules/patients/contact/contact";
import { lastText, wishParts } from "../../../modules/patients/contact/words";
import { ownRead } from "../pemeriksaan/own-read";

/** `at`: how the page writes a time; given only where somebody is about to call her. */
export async function AboutPatient({ patient, at }: { patient: string; at?: (iso: string) => string }) {
  const d = await ownRead("about-patient", (db) => aboutPatients(db, [patient]));
  const w = d?.wish[patient];
  const text = [...wishParts(w, { calls: Boolean(at) }), at && lastText(d?.last[patient], at)].filter(Boolean).join(" · ");
  if (!text && !w?.special) return null;
  return <p data-slot="about-patient" className="m-0 flex min-w-0 flex-wrap items-center gap-2 text-sm">{w?.special && <StatusBadge tone="neutral">Tamu khusus</StatusBadge>}<span className="min-w-0 [overflow-wrap:anywhere]">{text}</span></p>;
}
