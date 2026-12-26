/** Words a list of people can be searched with: a name, or at least three digits of a number. */
export const searchable = (q: string) => q.length >= 2 && q.length <= 80 && /[\p{L}]|\d.*\d.*\d/u.test(q);
export const SEARCH_HINT = "Ketik nama, atau paling sedikit 3 angka dari nomor HP.";
