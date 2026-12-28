// What is read as one thing stays on one line: a date ("28 Des 2026"), a time with its zone ("19.44 WIB"), a record number ("RM-000004") and a numbered
// room ("Ruang Tindakan 1"). Only the drawing: the text keeps its plain spaces, so a copy, an export, a search and a test read what the formatter wrote.
// Each is a box of its own that goes to the next line as a whole, and breaks inside only where it is wider than the line (a long number, large text).
import type { ReactNode } from "react";

const MONTH = "Jan(?:uari)?|Feb(?:ruari)?|Mar(?:et)?|Apr(?:il)?|Mei|Juni?|Juli?|Agu(?:stus)?|Sep(?:tember)?|Okt(?:ober)?|Nov(?:ember)?|Des(?:ember)?";
const UNIT = new RegExp(
  `(\\(?(?:RM-\\d+|\\b(?:\\d{1,2}[–-])?\\d{1,2} (?:${MONTH})\\b(?: \\d{4}\\b)?|\\b\\d{1,2}[.]\\d{2}(?:[.]\\d{2}|[–-]\\d{1,2}[.]\\d{2})? WI(?:B|TA|T)\\b|\\bRuang(?: [A-Za-z]+){1,2} \\d{1,2}\\b)[).,;:]*)`,
);

/** Text with its dates, times and numbers kept whole; anything else is given back as it is. */
export function whole(value: ReactNode): ReactNode {
  if (typeof value !== "string") return value;
  const parts = value.split(UNIT);
  if (parts.length === 1) return value;
  return parts.map((x, i) => (i % 2 ? <span key={i} data-whole="" className="inline-block max-w-full [:is(td,th)_&]:whitespace-nowrap">{x}</span> : x));
}
