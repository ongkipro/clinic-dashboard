// How a stored receipt body is shown and printed (BILL-19): the body is the frozen text written at payment (the tenant's
// receipt template or a built-in layout); presentation only — an empty tax ID line ("NPWP -", template_fill's '-' for a
// missing value) is left out, and the built-in "DD-MM-YYYY HH:MM" stamps read in the house format "1 Des 2026, 01.40 WIB".
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export const stamp = (s: string) =>
  s.replace(/\b(\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2})\b/g, (m, dd: string, mm: string, yyyy: string, hh: string, mi: string) =>
    MONTHS[Number(mm) - 1] ? `${Number(dd)} ${MONTHS[Number(mm) - 1]} ${yyyy}, ${hh}.${mi} WIB` : m);

/** A sale without a patient has no patient line. `cancelled`: a cancelled receipt no longer asks to be kept as proof of payment. */
export const receiptLines = (body: string, cancelled = false) =>
  body.split("\n").filter((l) => !/^(NPWP\s*-?|Pasien\s*-\s*(·\s*-?\s*)?)$/.test(l.trim()) && !(cancelled && /sebagai bukti pembayaran/i.test(l))).map(stamp);
/** The database writes "SIMULASI" as the first line of the frozen text of a simulated payment (0088), and of no other. For a reader that has only the text. */
export const isSimulatedBody = (body: string): boolean => body.startsWith("SIMULASI\n");
