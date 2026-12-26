// Petunjuk sebelum tindakan: the text a service has for its patients before the treatment, and the words the desk hands over. The text is the clinic's own,
// reviewed; the line about prescribed medicine is always added, whatever the text says. Never part of a WhatsApp reminder (PRIV-15): the desk copies or prints it.
import type pg from "pg";

export type BeforeCare = { name: string; text: string; days: number | null; clinic: string };
/** The text in force now; null when the service has none or the role does not handle appointments. */
export const beforeCare = async (db: pg.ClientBase, versionId: string): Promise<BeforeCare | null> => (await db.query(`select before_care($1) as r`, [versionId])).rows[0].r;

export type ReviewBefore = { text: string | null; days: number | null; active_text: string | null; active_days: number | null };
export const reviewBefore = async (db: pg.ClientBase, approvalId: string): Promise<ReviewBefore | null> => (await db.query(`select catalog_review_before($1) as r`, [approvalId])).rows[0].r;

export const MEDICINE_LINE = "Jangan menghentikan obat dari dokter tanpa bertanya dulu ke dokter Anda.";
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The first day the text asks for, for a treatment on `day` (both calendar dates of the branch). */
export const beforeFrom = (day: string, days: number | null): string | null => (days ? shift(day, -days) : null);
/** Days between today and the appointment when that is less than the text asks for; null when there is time enough or the day is past. */
export function shortNotice(day: string, today: string, days: number | null): number | null {
  const left = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return days && left >= 0 && left < days ? left : null;
}
