// The two marks of a starting text (N12): the line that says nobody has checked it yet, and a part that still has to be written. Both are plain
// text inside the document, so they need no column and nobody can overlook them. No server imports: forms, actions and modules use it.
export const DRAFT_LINE = "[DRAF: periksa bersama dokter penanggung jawab dan ahli hukum, lalu hapus baris ini]";
const MARK = /\[\s*DRAF\b[^\]\n]*\]?/i;
const BLANK = /\[\s*isi\s*:\s*([^\]\n]*)\]?/gi;

/** `body` with the draft line on top. */
export const asDraft = (body: string) => `${DRAFT_LINE}\n\n${body}`;
export const isDraftText = (body: string) => MARK.test(body);
/** The text without its draft marks; the line they stood on goes too. */
export const clearDraftMark = (body: string) => body.replace(new RegExp(`^[ \\t]*${MARK.source}[ \\t]*(?:\\r?\\n){0,2}`, "gim"), "").replace(new RegExp(MARK.source, "gi"), "");
/** What still has to be written, as the text names it: "[isi: alasan rujukan]" gives "alasan rujukan". */
export const blanksIn = (body: string) => [...body.matchAll(BLANK)].map((m) => m[1].trim() || "bagian kosong");
/** The same marks for the database: a POSIX pattern for `~*`. */
export const DRAFT_SQL = "\\[\\s*DRAF\\M";
