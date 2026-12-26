// The name of a company as it stands in its deed: one rule for KlinikMu's own profile and for every clinic, the same as clinic_legal_name and
// clinic_legal_name_ok in the database (0554), which decide. Pure: the forms of the console check it before sending.
const FORMS = ["PT", "CV", "Koperasi", "Yayasan", "Perum", "Persero"];
export const LEGAL_NAME = /^(PT|CV|Koperasi|Yayasan|Perum|Persero) [\p{L}\p{N}][\p{L}\p{N} .,&'()-]{1,119}$/u;

/** One way of writing it: single spaces, and "PT.", "pt" or "Pt" become "PT". */
export function legalName(typed: string): string {
  const [first, ...rest] = typed.trim().split(/\s+/);
  const form = FORMS.find((x) => x.toLowerCase() === first.replace(/\.+$/, "").toLowerCase());
  return [form ?? first, ...rest].join(" ");
}
/** What is wrong with it, in words: the form in front, or a sign the deed's name cannot have. */
export const legalNameFault = (typed: string): string => (FORMS.some((x) => legalName(typed).startsWith(`${x} `))
  ? "Nama setelah PT atau CV berisi 2 sampai 120 karakter: huruf, angka, spasi, titik, koma, petik, kurung, & dan tanda hubung."
  : "Nama badan usaha harus diawali PT, CV, Koperasi, Yayasan, Perum atau Persero.");
export const legalNameOk = (typed: string): boolean => LEGAL_NAME.test(legalName(typed));
