// Salinan Rekam Medis (CLINICAL-39, 0228). A plain module: the page, the notifications and their test read the readers from here.
export const READERS = new Set(["doctor", "records_officer", "facility_head"]);
export const WAIT_HOURS = 48; // before the facility head may check in the doctor's place (record_copy_task_approve holds the same number)
export const dateOnly = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
export const day = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))} WIB`;

/** The person of this clinic behind the duty, by name (AU-clinical-14). */
export const officerText = (names: readonly string[]) => `petugas pelindungan data${names.length > 0 ? ` (${new Intl.ListFormat("id-ID", { type: "disjunction" }).format(names)})` : ""}`;
