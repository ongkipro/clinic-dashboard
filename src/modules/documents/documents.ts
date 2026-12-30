// Document templates (UX-54, SET-32) and signed medical letters (PR-74; T-058, DEC-067). Every call runs inside
// withTenantContext; the database decides authority (templates: owner and admin pusat, the facility head for
// consent and letter templates; letters: the doctor of the visit's branch, the examining doctor when there is an
// examination), validates placeholders and refuses patient data in templates. Writers go through runCommand
// (idempotency key, go-live gate); the command body is kept only as a fingerprint and the stored results hold ids.
import type pg from "pg";
import { blanksIn, DRAFT_SQL } from "../../lib/draft-text";
import { CommandError, runCommand, type Json } from "../../lib/command";
import { renderPdf } from "../clinical/records/pdf";
import { at } from "../clinical/records/records";
import { type StepUp, verifyStepUp } from "../../auth/server";
import { assertProductionGoLive } from "../vendor/profile/profile";
import type { LETTER_STATES, LETTER_TYPES, LETTER_VERSION_KINDS, PAPER_SIZES, TEMPLATE_KINDS, TEMPLATE_STATES } from "./schema";
import { refusals } from "../refusals";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);

export class DocumentError extends CommandError {}
const { call } = refusals(DocumentError, KNOWN);
async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, sql: string, args: unknown[], after?: (c: pg.ClientBase, r: T) => Promise<void>) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<T>(db, { command: name, key, body }, async (c) => {
    const r = ((await c.query(sql, args)).rows[0]?.r ?? null) as T;
    await after?.(c, r); // under the command's locks; a refusal undoes it
    return r;
  }));
  if (!out.ok) throw out.error;
  return { result: out.result, replayed: out.replayed };
}

export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
export type LetterType = (typeof LETTER_TYPES)[number];
export type Paper = (typeof PAPER_SIZES)[number];
export type TemplateState = (typeof TEMPLATE_STATES)[number];
export type LetterState = (typeof LETTER_STATES)[number];
export type LetterVersionKind = (typeof LETTER_VERSION_KINDS)[number];

// ── Templates (UX-54) ────────────────────────────────────────────────────────────────────────────
export type NewTemplate = { kind: TemplateKind; letterType?: LetterType; name: string; body: string; paper: Paper };
// Simpan Versi: a new template, or a new version of an existing one (the previous active version retires). `shown`: the version the page showed; when
// someone saved another one meanwhile, this one is refused instead of taking its place (N12).
export async function saveTemplate(db: pg.ClientBase, key: string, templateId: string | null, t: NewTemplate | { body: string; paper: Paper }, shown?: string) {
  const p: Record<string, Json> = { body: t.body, paper: t.paper };
  if (!templateId) {
    const n = t as NewTemplate;
    p.kind = n.kind;
    p.name = n.name;
    if (n.letterType !== undefined) p.letter_type = n.letterType;
  }
  const out = await command<{ template_id: string; version_id: string }>(db, "template_save", key, { template_id: templateId, template: p, ...(shown ? { shown } : {}) },
    `select template_save($1, $2::jsonb) as r`, [templateId, JSON.stringify(p)], async (c, r) => {
      if (!shown) return;
      const next = await c.query(`select 1 from document_template_versions n join document_template_versions s on s.template_id = n.template_id and s.version = n.version - 1
                                   where n.id = $1 and s.id = $2`, [r.version_id, shown]);
      if (!next.rowCount) throw new DocumentError("ERR_VERSION_CONFLICT", "template_changed");
    });
  return { templateId: out.result.template_id, versionId: out.result.version_id, replayed: out.replayed };
}
export async function retireTemplate(db: pg.ClientBase, key: string, templateId: string) {
  const out = await command(db, "template_retire", key, { template_id: templateId }, `select template_retire($1) as r`, [templateId]);
  return { replayed: out.replayed };
}

export type TemplateRow = {
  id: string; kind: TemplateKind; letter_type: LetterType | null; name: string; state: TemplateState;
  version: number | null; version_id: string | null; used: boolean; updated_at: string | null;
};
export type TemplateDetail = {
  id: string; kind: TemplateKind; letter_type: LetterType | null; name: string; state: TemplateState; writable: boolean;
  required: string[]; allowed: string[];
  versions: { id: string; version: number; state: TemplateState; paper: Paper; body: string; used: boolean; created_at: string; created_by_name: string; preview: string }[];
};
export async function listTemplates(db: pg.ClientBase, kind: TemplateKind | null): Promise<{ role: string; templates: TemplateRow[] }> {
  return (await call(() => db.query(`select template_list($1) as r`, [kind]))).rows[0].r;
}
export async function getTemplate(db: pg.ClientBase, templateId: string): Promise<TemplateDetail> {
  return (await call(() => db.query(`select template_get($1) as r`, [templateId]))).rows[0].r;
}
// Of these template versions, the ones whose text still carries the draft line of a starting text (N12). RLS decides what the role reads.
export async function draftVersions(db: pg.ClientBase, versionIds: string[]): Promise<Set<string>> {
  if (!versionIds.length) return new Set();
  return new Set((await db.query(`select id from document_template_versions where id = any($1::uuid[]) and body ~* $2`, [versionIds, DRAFT_SQL])).rows.map((r) => r.id as string));
}

// ── Letters (PR-74) ──────────────────────────────────────────────────────────────────────────────
// A template that is still marked as a draft starts no letter (N12).
export async function createLetter(db: pg.ClientBase, key: string, visitId: string, templateVersionId: string) {
  if ((await draftVersions(db, [templateVersionId])).size) throw new DocumentError("ERR_INVALID_INPUT", "template_draft");
  const out = await command<string>(db, "letter_create", key, { visit_id: visitId, template_version_id: templateVersionId },
    `select letter_create($1, $2) as r`, [visitId, templateVersionId]);
  return { letterId: out.result, replayed: out.replayed };
}
export async function saveLetter(db: pg.ClientBase, key: string, letterId: string, body: string) {
  const out = await command(db, "letter_save", key, { letter_id: letterId, body }, `select letter_save($1, $2) as r`, [letterId, body]);
  return { replayed: out.replayed };
}
// A part the doctor still has to write ("[isi: ...]", N12) is neither signed nor put into a correction.
function noBlanks(body: string | undefined) {
  if (body && blanksIn(body).length) throw new DocumentError("ERR_INVALID_INPUT", "blank_left");
}
// Signing needs the same step-up proof as the examination (T-053), minted only by the auth factory (HYG-026), and
// the draft's updated_at as the page showed it (`shown`, HYG-AUDIT-90: signRecord's rule).
export async function signLetter(db: pg.ClientBase, key: string, letterId: string, stepUp: StepUp, shown?: string) {
  if (!(await verifyStepUp(db, stepUp))) throw new DocumentError("ERR_FORBIDDEN", "step_up_required");
  // RLS gives the letters of the branch; one it does not give is refused by letter_sign itself. A draft only: a repeated click on a signed one replays.
  noBlanks((await db.query(`select body from medical_letters where id = $1 and state = 'draft'`, [letterId])).rows[0]?.body);
  const out = shown === undefined
    ? await command<string>(db, "letter_sign", key, { letter_id: letterId }, `select letter_sign($1) as r`, [letterId])
    : await command<string>(db, "letter_sign", key, { letter_id: letterId, shown }, `select letter_sign($1, $2::timestamptz) as r`, [letterId, shown]);
  return { versionId: out.result, replayed: out.replayed };
}
// After 48 h letter_correct refuses with ERR_VERSION_CONFLICT correction_window_closed (0169): a new letter replaces it.
export type LetterCorrection = { kind: "version"; id: string };
// `seen`: the version the page showed; a correction written over a newer one is refused (the rule of correctRecord).
export async function correctLetter(db: pg.ClientBase, key: string, letterId: string, body: string, reason: string, seen?: number) {
  noBlanks(body);
  const out = await command<LetterCorrection>(db, "letter_correct", key, { letter_id: letterId, body, reason },
    `select letter_correct($1, $2, $3) as r`, [letterId, body, reason], async (c, r) => { // not on a replay: the page may show the new version by then
      if (seen === undefined) return;
      const { rows } = await c.query<{ version: number }>(`select version from medical_letter_versions where id = $1`, [r.id]);
      if (rows[0]?.version !== seen + 1) throw new DocumentError("ERR_VERSION_CONFLICT", "stale_version");
    });
  return { ...out.result, replayed: out.replayed };
}

export type LetterRow = {
  id: string; visit_id: string; patient_id: string; letter_type: LetterType; state: LetterState; patient_name: string; patient_mrn: string;
  author_id: string; author_name: string; template_name: string; created_at: string; signed_at: string | null; version: number | null;
};
export type LetterDetail = LetterRow & {
  branch_name: string; timezone: string; updated_at: string; own: boolean; body: string; correctable_direct: boolean; pending_correction: boolean;
  versions: { id: string; version: number; kind: LetterVersionKind; body: string; reason: string | null; created_at: string; approved: boolean }[];
};
export type LetterOptions = {
  branch_name: string;
  visits: { visit_id: string; patient_name: string; patient_mrn: string; checked_in_at: string; examined_by_other: boolean }[];
  earlier: { visit_id: string; patient_name: string; patient_mrn: string; checked_in_at: string }[];
  templates: { version_id: string; name: string; letter_type: LetterType }[];
};
export async function listLetters(db: pg.ClientBase, filter: { patientId?: string; visitId?: string } = {}): Promise<{ role: string; letters: LetterRow[] }> {
  return (await call(() => db.query(`select letter_list($1, $2) as r`, [filter.patientId ?? null, filter.visitId ?? null]))).rows[0].r;
}
/** The letters of a period in days of the branch (0580), for the readers of listLetters; `more`: there are over two hundred. */
export async function lettersBetween(db: pg.ClientBase, from: string, to: string): Promise<{ role: string; more: boolean; letters: LetterRow[] }> {
  return (await call(() => db.query(`select letter_period($1::date, $2::date) as r`, [from, to]))).rows[0].r;
}
export async function getLetter(db: pg.ClientBase, letterId: string): Promise<LetterDetail> {
  return (await call(() => db.query(`select letter_get($1) as r`, [letterId]))).rows[0].r;
}
export async function letterOptions(db: pg.ClientBase, visitId: string | null): Promise<LetterOptions> {
  const o: LetterOptions = (await call(() => db.query(`select letter_options($1) as r`, [visitId]))).rows[0].r;
  const drafts = await draftVersions(db, o.templates.map((t) => t.version_id));
  return { ...o, templates: o.templates.filter((t) => !drafts.has(t.version_id)) };
}

export const LETTER_TITLE: Record<LetterType, string> = { surat_keterangan: "Surat Keterangan", rujukan: "Surat Rujukan", resume: "Resume Medis" };

export function letterSignature(l: LetterDetail): string {
  const v = l.versions[0];
  return `Ditandatangani secara elektronik oleh ${l.author_name} pada ${at(l.signed_at!, l.timezone)} · versi ${v?.version ?? 1}`;
}

export type LetterHead = { legal: string; branch: string; address: string | null; phone: string | null };

export async function letterHead(db: pg.ClientBase, branchId: string): Promise<LetterHead> {
  const row = (await db.query<LetterHead>(
    `select t.legal_name as legal, b.name as branch, b.address, b.whatsapp_number as phone from branches b join tenants t on t.id = b.tenant_id where b.id = $1`,
    [branchId],
  )).rows[0];
  return row ?? { legal: "", branch: "", address: null, phone: null };
}

export function letterLines(
  head: LetterHead & { clinic: string },
  body: string,
): { clinic: string; legal: string | null; branch: string | null; address: string | null; phone: string | null } {
  const lines = new Set(body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
  const keep = (v: string | null | undefined) => {
    const s = v?.trim() || null;
    return s && !lines.has(s) ? s : null;
  };
  const clinic = head.clinic.trim();
  const legal = keep(head.legal);
  return {
    clinic,
    legal: legal && legal !== clinic ? legal : null,
    branch: keep(head.branch),
    address: keep(head.address),
    phone: head.phone?.trim() || null,
  };
}

// The PDF of a signed letter (its current version): optional letterhead, title, body, signature line (branch time). Drafts have no PDF.
export function letterPdf(l: LetterDetail, head?: readonly string[]): Buffer {
  if (l.state !== "signed") throw new DocumentError("ERR_VERSION_CONFLICT", "not_signed");
  const prefix = head?.filter((line) => line.trim() !== "") ?? [];
  return renderPdf([
    ...(prefix.length > 0 ? [...prefix.map((text) => ({ text })), { text: "" }] : []),
    { text: LETTER_TITLE[l.letter_type].toUpperCase(), bold: true },
    { text: "" },
    { text: l.body },
    { text: "" },
    { text: letterSignature(l) },
  ]);
}
