// The 72 hours of a request about personal data and of a data breach (0553): what still waits, for the first page of the privacy officers, and the
// worker's scan that tells them in the bell. Counts and times only: no name and no text leaves the database here.
import type pg from "pg";
import { countEachTenant } from "../../lib/each-tenant";

export type DeadlineKind = "data_subject_request" | "contact_clearing" | "breach";
/** minutes: until the nearest deadline (below zero: past it). id: the matter, when only one waits. */
export type Deadline = { kind: DeadlineKind; n: number; late: number; minutes: number; id: string | null };

/** The privacy officers only (the Owner, an Admin Pusat with the data-protection duty); anyone else is refused by the database. */
export const privacyDeadlines = async (db: pg.ClientBase): Promise<Deadline[]> => (await db.query(`select privacy_deadlines() as r`)).rows[0].r;

/** Every five minutes: 24 hours or less left, and the time over. Each recipient is told once of each. */
export const runPrivacyDeadlineScan = (worker: pg.Pool | pg.ClientBase, now?: string) =>
  countEachTenant(worker, "privacy.deadlines", `select privacy_deadline_scan_tenant($1, $2::timestamptz) as n`, now ?? null);
