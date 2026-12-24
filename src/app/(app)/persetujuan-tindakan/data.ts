// Persetujuan Tindakan data (UX-39, PR-11; T-054): the consents needed today at the active branch and one visit's
// page. Doctor or nurse of the branch (DEC-065); the database decides.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type ConsentPage, consentPage, type ConsentQueue, consentQueue, type ConsentText, consentText, contraindicationsOf } from "../../../modules/clinical/consent/consent";
import { type Caution, cautionValues, patientCautions } from "../../../modules/clinical/intake/intake";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";

export const READERS = new Set(["doctor", "nurse"]);

export type QueueData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string } // `role`: the acting role, for the way out on the refusal
  | { kind: "no-branch" }
  // `allergies`: the recorded allergy answers by patient; null: not read, and the page says so.
  | { kind: "ok"; ctx: RenderedContext; queue: ConsentQueue; allergies: Map<string, string[]> | null };

export async function loadQueue(): Promise<QueueData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => {
    const queue = await consentQueue(db, c.activeBranchId!);
    const open = queue.visits.filter((v) => !v.closed && v.plans.length > 0);
    const ids = open.flatMap((v) => (v.patient_id ? [v.patient_id] : []));
    const allergies = ids.length < open.length ? null : ids.length === 0 ? new Map<string, string[]>() : await underSavepoint(db, () => cautionValues(db, ids));
    return { kind: "ok" as const, ctx: renderedContext(c), queue, allergies };
  });
}

export type PageData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string } // `role`: the acting role, for the way out on the refusal
  | { kind: "not-found" }
  | { kind: "ok"; ctx: RenderedContext; page: ConsentPage; texts: Record<string, ConsentText>; staffId: string; isDoctor: boolean;
      // Who signs (rank 9): the birth date, and the allergies (null when they could not be read, never shown as "none").
      birthDate: string | null; today: string; cautions: Caution[] | null; risks: Record<string, string> };

// The allergy cautions of the patient, as Ruang Tindakan reads them (patient_cautions: doctor and nurse of the branch), under a savepoint.
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
const cautionsOf = (db: Db, patientId: string): Promise<Caution[] | null> => underSavepoint(db, () => patientCautions(db, patientId));
async function underSavepoint<T>(db: Db, fn: () => Promise<T>): Promise<T | null> {
  await db.query("savepoint consent_cautions");
  try {
    const c = await fn();
    await db.query("release savepoint consent_cautions");
    return c;
  } catch (e) {
    await db.query("rollback to savepoint consent_cautions");
    if (e instanceof CommandError) return null;
    throw e;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function loadPage(visitId: string): Promise<PageData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (!UUID.test(visitId)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const page = await consentPage(db, visitId);
      const texts: Record<string, ConsentText> = {};
      // The text to sign for each plan that has items and an open visit (the same text the database checks).
      if (!page.visit.closed && page.examination) {
        for (const p of page.plans) if (p.items.length > 0) texts[p.plan_id] = await consentText(db, visitId, p.plan_id);
      }
      // The birth date as text, from the patient's own row (patients_read admits both roles; the consent reader does not carry it).
      // The age is counted on the branch's own date (the visit is at the active branch: the reader above refused any other).
      const who = (await db.query<{ today: string; b: string | null }>(
        `select (clock_timestamp() at time zone (select timezone from branches where id = $2))::date::text as today, (select birth_date::text from patients where id = $1) as b`,
        [page.patient.id, c.activeBranchId])).rows[0];
      return { kind: "ok" as const, ctx: renderedContext(c), page, texts, staffId: c.staffId, isDoctor: c.actingRole === "doctor", birthDate: who.b, today: who.today, cautions: await cautionsOf(db, page.patient.id), risks: await contraindicationsOf(db, page) };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
