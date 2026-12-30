// Templat Dokumen (UX-54) and Surat (19:92) data (PR-74; T-058). The database decides what each role reads
// (DEC-067): templates for owner, admin pusat and facility head (clinical kinds), letter templates for doctors;
// letters for the doctor, facility head and records officer of the active branch.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import {
  draftVersions, getLetter, getTemplate, letterHead, letterOptions, lettersBetween, listLetters, listTemplates, type LetterDetail, type LetterHead, type LetterOptions, type LetterRow, type TemplateDetail, type TemplateKind,
  type TemplateRow,
} from "../../../modules/documents/documents";
import { getPatient } from "../../../modules/patients/patients";
import { todayAt } from "../branch-time";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { LETTER_READERS, TEMPLATE_WRITERS } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };
const notFound = (e: unknown) => e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN");

async function context(roles: Set<string>, needsBranch: boolean) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const active = rc.kind === "ok" ? rc.active : null;
  const c = active?.context ?? null;
  if (!active || !c || !roles.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (needsBranch && !c.activeBranchId) return { kind: "no-branch" as const };
  return { kind: "ok" as const, c, active };
}

// The /templat index: where the acting role goes, or the role that has no page here.
export async function homeFor(): Promise<{ to?: string; role?: string }> {
  const rc = await requestContext();
  if (rc.kind !== "ok") return {};
  const role = rc.active.context.actingRole;
  return { role, to: TEMPLATE_WRITERS.has(role) ? "/templat/dokumen" : LETTER_READERS.has(role) ? "/templat/surat" : undefined };
}
const zoneOf = async (db: Parameters<typeof listLetters>[0], branch: string) =>
  ((await db.query(`select timezone from branches where id = $1`, [branch])).rows[0]?.timezone as string | undefined) ?? "Asia/Jakarta";

export type TemplatesData = Base | { kind: "ok"; role: string; templates: TemplateRow[]; drafts: Set<string> };
export async function loadTemplates(kind: TemplateKind | null): Promise<TemplatesData> {
  const x = await context(TEMPLATE_WRITERS, false);
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => {
    const list = await listTemplates(db, kind);
    // By template: the active version still carries the draft line of a starting text (N12). Letters only: a receipt is in use once it is saved.
    const open = await draftVersions(db, list.templates.flatMap((t) => (t.kind === "letter" && t.state === "active" && t.version_id ? [t.version_id] : [])));
    return { kind: "ok" as const, ...list, drafts: new Set(list.templates.filter((t) => t.version_id && open.has(t.version_id)).map((t) => t.id)) };
  });
}

export type TemplateData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; role: string; template: TemplateDetail };
export async function loadTemplate(id: string): Promise<TemplateData> {
  const x = await context(TEMPLATE_WRITERS, false);
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(x.c), role: x.c.actingRole, template: await getTemplate(db, id) }));
  } catch (e) {
    if (notFound(e)) return { kind: "not-found" };
    throw e;
  }
}

export type NewTemplateData = Base | { kind: "ok"; ctx: RenderedContext; role: string };
export async function loadNewTemplate(): Promise<NewTemplateData> {
  const x = await context(TEMPLATE_WRITERS, false);
  if (x.kind !== "ok") return x;
  return { kind: "ok", ctx: renderedContext(x.c), role: x.c.actingRole };
}

export type LettersAsked = { patient: string | null; from: string | null; to: string | null };
export type LettersData = Base | { kind: "ok"; role: string; timezone: string; today: string; letters: LetterRow[]; more: boolean; from: string | null; to: string | null; patient: { id: string; name: string } | null };
/** The list of Surat: the last thirty days, or a chosen period, or one patient however long ago (with a period: the letters of that patient in it). */
export async function loadLetters(q: LettersAsked): Promise<LettersData> {
  const x = await context(LETTER_READERS, true);
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => {
    const timezone = await zoneOf(db, x.c.activeBranchId!);
    const today = todayAt(timezone);
    // An open end means until today, an open start from the first letter on; a period the wrong way round is no period.
    const asked = Boolean(q.from || q.to);
    let [from, to] = asked ? [q.from ?? "2000-01-01", q.to ?? today] : [null, null];
    if (from && to && from > to) [from, to] = [null, null];
    const base = { kind: "ok" as const, timezone, today, from: from && (q.from ?? null), to };
    const person = q.patient && UUID.test(q.patient) ? await getPatient(db, q.patient) : null;
    if (person) {
      const all = await listLetters(db, { patientId: person.id });
      const inside = (l: LetterRow) => { const day = todayAt(timezone, new Date(l.created_at)); return !from || !to || (day >= from && day <= to); };
      return { ...base, role: all.role, letters: all.letters.filter(inside), more: false, patient: { id: person.id, name: person.fullName } };
    }
    const list = from && to ? await lettersBetween(db, from, to) : { ...(await listLetters(db)), more: false };
    return { ...base, ...list, patient: null };
  });
}

export type LetterData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; letter: LetterDetail; head: LetterHead & { clinic: string }; by: string };
export async function loadLetter(id: string): Promise<LetterData> {
  const x = await context(LETTER_READERS, true);
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const letter = await getLetter(db, id);
      // letter_get answers only in the letter's own branch, so the active branch is the branch of the letter
      const head = await letterHead(db, x.c.activeBranchId!);
      return {
        kind: "ok" as const,
        ctx: renderedContext(x.c),
        letter,
        head: { clinic: x.active.clinic.name, ...head },
        by: x.active.staffName,
      };
    });
  } catch (e) {
    if (notFound(e)) return { kind: "not-found" };
    throw e;
  }
}

export type NewLetterData = Base | { kind: "ok"; ctx: RenderedContext; timezone: string; options: LetterOptions; letters: LetterRow[] };
// Buat Surat (doctor only): today's visits at the branch and earlier visits examined by this doctor (30 days, or the named one), and the letters already written for it.
export async function loadNewLetter(visit: string | null): Promise<NewLetterData> {
  const x = await context(new Set(["doctor"]), true);
  if (x.kind !== "ok") return x;
  const v = visit && UUID.test(visit) ? visit : null;
  return withTenantContext(await appPool(), x.c, async (db) => ({
    kind: "ok" as const, ctx: renderedContext(x.c), timezone: await zoneOf(db, x.c.activeBranchId!), options: await letterOptions(db, v), letters: v ? (await listLetters(db, { visitId: v })).letters : [],
  }));
}
