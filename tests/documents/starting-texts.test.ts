// N12: from an empty page to a signed letter. The starting texts pass the database's own rules; a draft starts no letter; a part the doctor has
// not written is not signed; consent and legal templates, which nothing reads, are made and changed by nobody. The real actions and database.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ context: null as unknown, app: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn((to: string) => { throw new Error(`to ${to}`); }), usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({ kind: "ok", active: { context: io.context } })),
  appPool: vi.fn(async () => io.app),
}));
vi.mock("../../src/auth/instance", () => ({
  getAuth: async () => ({
    stepUp: async () => stepUpForTests(),
    freshStepUp: async () => stepUpForTests(),
  }),
}));

import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { clearDraftMark } from "../../src/lib/draft-text";
import { correctLetter, createLetter, draftVersions, getLetter, getTemplate, letterOptions, letterPdf, saveLetter, saveTemplate, signLetter } from "../../src/modules/documents/documents";
import { renderedContext } from "../../src/modules/org/context/context";
import { type ActingContext, assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

const { correctLetterAction, retireTemplateAction, saveTemplateAction } = await import("../../src/app/(app)/templat/actions");
const { loadTemplates } = await import("../../src/app/(app)/templat/data");
const { LETTER_STARTER, RECEIPT_STARTER } = await import("../../src/app/(app)/templat/starters");

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)
let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let tenantId: string;
let visitId: string;
const who = {} as Record<"AP" | "FH" | "DOC" | "NUR" | "BFH" | "BDOC", ActingContext>;
const as = <R>(c: ActingContext, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, c, fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${(e as Error).message}`));
const key = () => crypto.randomUUID();

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.app = app;
  let n = 0;
  const clinic = async () => {
    const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Teks Awal Sintetis', 'emkm')`, [t]);
    const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'T1', 'Cabang Uji', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
    const person = async (role: Role, atBranch = true) => {
      const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`teks${++n}@klinik-sintetis.test`])).rows[0].id as string;
      const { staffId } = await createMembership(owner, { tenantId: t, accountId: acc, displayName: `Staf ${role}` });
      const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
      if (atBranch) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
      return resolveContext(app, acc, { tenantId: t, actingRole: role, activeBranchId: atBranch ? b : undefined });
    };
    return { t, b, person };
  };
  const a = await clinic();
  const other = await clinic();
  tenantId = a.t;
  who.AP = await a.person("admin_pusat", false);
  who.FH = await a.person("facility_head");
  who.DOC = await a.person("doctor");
  who.NUR = await a.person("nurse");
  who.BFH = await other.person("facility_head");
  who.BDOC = await other.person("doctor");
  const id = key().replace(/-/g, "");
  const pid = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000001', 'Pasien Uji', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $5, 'fo_cashier') returning id`,
    [a.t, a.b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), who.DOC.staffId])).rows[0].id as string;
  visitId = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [a.t, a.b, pid, who.DOC.staffId])).rows[0].id as string;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

/** Posts a form as the page of this person does. */
function post(c: ActingContext, values: Record<string, string>): FormData {
  io.context = c;
  const f = new FormData();
  const r = renderedContext(c);
  for (const [k, v] of Object.entries({ ctx_t: r.t, ctx_r: r.r, ctx_b: r.b, key: key(), ...values })) f.set(k, v);
  return f;
}
const answer = (p: Promise<{ error?: string; ok?: string }>) => p.then((s) => s.error ?? s.ok ?? "", (e: Error) => e.message);
const idIn = (s: string) => /^to \/templat\/dokumen\/([0-9a-f-]{36})$/.exec(s)?.[1] ?? s;
const letter = (type: string, body: string, name = "Surat Uji") => ({ kind: "letter", letter_type: type, name, paper: "a4", body });

describe("a letter from the starting text", () => {
  it("the facility head saves it as a draft, no letter starts from it, checked it does, and the doctor signs only a complete letter", async () => {
    const f = post(who.FH, letter("rujukan", LETTER_STARTER.rujukan));
    const template = idIn(await answer(saveTemplateAction({}, f)));
    expect(template).toMatch(/^[0-9a-f-]{36}$/);
    io.context = who.FH;
    expect(idIn(await answer(saveTemplateAction({}, f)))).toBe(template); // the second click: one template
    expect((await h.admin.query(`select count(*)::int n from document_templates where tenant_id = $1 and letter_type = 'rujukan'`, [tenantId])).rows[0].n).toBe(1);
    const draft = (await as(who.FH, (db) => getTemplate(db, template))).versions[0];
    const list = await loadTemplates(null);
    expect(list.kind === "ok" && [...list.drafts]).toEqual([template]);
    expect((await as(who.DOC, (db) => letterOptions(db, null))).templates).toEqual([]);
    expect(await why(as(who.DOC, (db) => createLetter(db, key(), visitId, draft.id)))).toBe("ERR_INVALID_INPUT:template_draft");

    const checked = clearDraftMark(draft.body);
    expect(await answer(saveTemplateAction({}, post(who.FH, { template, kind: "letter", paper: "a4", body: checked })))).toBe("Versi baru tersimpan dan kini berlaku.");
    const offered = (await as(who.DOC, (db) => letterOptions(db, null))).templates;
    expect(offered.map((t) => t.letter_type)).toEqual(["rujukan"]);
    const { letterId } = await as(who.DOC, (db) => createLetter(db, key(), visitId, offered[0].version_id));
    const l = await as(who.DOC, (db) => getLetter(db, letterId));
    expect(l.body).toContain("Nama: Pasien Uji");
    expect(l.body).toContain("[isi: alasan rujukan]");
    const step = stepUpForTests();
    expect(await why(as(who.DOC, (db) => signLetter(db, key(), letterId, step)))).toBe("ERR_INVALID_INPUT:blank_left");
    await as(who.DOC, (db) => saveLetter(db, key(), letterId, l.body.replace(/\[isi: [^\]]*\]/g, "sudah ditulis")));
    const k = key();
    const first = await as(who.DOC, (db) => signLetter(db, k, letterId, step));
    expect((await as(who.DOC, (db) => signLetter(db, k, letterId, step))).versionId).toBe(first.versionId);
    const signed = await as(who.DOC, (db) => getLetter(db, letterId));
    expect(letterPdf(signed).subarray(0, 5).toString()).toBe("%PDF-");
    expect(await why(as(who.DOC, (db) => correctLetter(db, key(), letterId, `${signed.body}\n[isi: catatan]`, "Tambah catatan")))).toBe("ERR_INVALID_INPUT:blank_left");
  });

  it("every starting text passes the database's rules for its kind", async () => {
    for (const [letterType, body] of Object.entries(LETTER_STARTER))
      await as(who.AP, (db) => saveTemplate(db, key(), null, { kind: "letter", letterType: letterType as "resume", name: `Awal ${letterType}`, body, paper: "a4" }));
    const r = await as(who.AP, (db) => saveTemplate(db, key(), null, { kind: "receipt", name: "Struk Awal", body: RECEIPT_STARTER, paper: "80mm" }));
    expect((await as(who.AP, (db) => getTemplate(db, r.templateId))).versions[0].preview).not.toMatch(/\{\{|\[/);
  });

  it("another clinic and another role get nothing: no draft marks, no save", async () => {
    const id = (await h.admin.query(`select v.id from document_template_versions v where v.tenant_id = $1 and v.body like '[DRAF%' limit 1`, [tenantId])).rows[0].id as string;
    expect((await as(who.FH, (db) => draftVersions(db, [id]))).size).toBe(1);
    for (const c of [who.BFH, who.BDOC, who.NUR]) expect((await as(c, (db) => draftVersions(db, [id]))).size).toBe(0);
    expect(await why(as(who.BDOC, (db) => createLetter(db, key(), visitId, id)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await answer(saveTemplateAction({}, post(who.NUR, letter("resume", clearDraftMark(LETTER_STARTER.resume)))))).toBe("Peran ini tidak dapat mengubah dokumen ini.");
  });
});

describe("two people and one template", () => {
  it("a text saved from a page that is no longer the latest is refused; the retry of a saved one replays", async () => {
    const body = clearDraftMark(LETTER_STARTER.resume);
    const t = await as(who.AP, (db) => saveTemplate(db, key(), null, { kind: "letter", letterType: "resume", name: "Dua Orang", body, paper: "a4" }));
    const save = (c: ActingContext, text: string, shown = t.versionId) => post(c, { template: t.templateId, kind: "letter", paper: "a4", body: text, shown });
    const f = save(who.FH, `${body}\nDari penanggung jawab.`);
    expect(await answer(saveTemplateAction({}, f))).toMatch(/^Versi baru tersimpan/);
    io.context = who.FH;
    expect(await answer(saveTemplateAction({}, f))).toMatch(/^Versi baru tersimpan/); // the answer was lost: same key, one version
    expect(await answer(saveTemplateAction({}, save(who.AP, `${LETTER_STARTER.resume}\nDari pusat.`)))).toMatch(/diubah orang lain/);
    const now = await as(who.AP, (db) => getTemplate(db, t.templateId));
    expect(now.versions.map((v) => v.version)).toEqual([2, 1]);
    expect(now.versions[0].body).toContain("Dari penanggung jawab.");
    expect(await answer(saveTemplateAction({}, save(who.AP, `${body}\nDari pusat.`, now.versions[0].id)))).toMatch(/^Versi baru tersimpan/);
  });
});

describe("a receipt prints at once, so it is never a draft", () => {
  it("one with a draft mark or an unwritten part is refused, new or changed; an old one with the mark is shown as in use", async () => {
    const receipt = (x: string) => ({ kind: "receipt", name: "Struk Draf", paper: "80mm", body: `${RECEIPT_STARTER}\n${x}` });
    for (const x of ["[DRAF]", "[isi: ucapan]"]) expect(await answer(saveTemplateAction({}, post(who.AP, receipt(x)))), x).toMatch(/^Struk langsung dipakai di Kasir/);
    const old = await as(who.AP, (db) => saveTemplate(db, key(), null, { kind: "receipt", name: "Struk Lama", body: `[DRAF] ${RECEIPT_STARTER}`, paper: "80mm" }));
    io.context = who.AP;
    const list = await loadTemplates(null);
    expect(list.kind === "ok" && list.drafts.has(old.templateId)).toBe(false);
    // Whatever kind the form names.
    expect(await answer(saveTemplateAction({}, post(who.AP, { ...receipt("[DRAF]"), template: old.templateId, kind: "letter" })))).toMatch(/^Struk langsung dipakai di Kasir/);
  });
});

describe("consent and legal templates", () => {
  const CONSENT = "{{klinik.nama}} {{pasien.nama}} {{pasien.no_rm}} {{tindakan.daftar}} {{tindakan.risiko}} {{tanggal}} {{tanda_tangan}}";
  it("are not made or changed from the page, whatever kind the form names; one made earlier is retired and stays readable", async () => {
    expect(await answer(saveTemplateAction({}, post(who.AP, { kind: "consent", name: "Persetujuan", paper: "a4", body: CONSENT })))).toBe("Pilih jenis templat.");
    const old = await as(who.AP, (db) => saveTemplate(db, key(), null, { kind: "consent", name: "Persetujuan Lama", body: CONSENT, paper: "a4" }));
    for (const kind of ["consent", "letter"])
      expect(await answer(saveTemplateAction({}, post(who.AP, { template: old.templateId, kind, paper: "a4", body: `${CONSENT} baru` })))).toMatch(/^Jenis dokumen ini tidak dipakai/);
    expect(await answer(retireTemplateAction({}, post(who.AP, { template: old.templateId })))).toMatch(/^Templat dipensiunkan/);
    expect((await as(who.AP, (db) => getTemplate(db, old.templateId))).versions).toHaveLength(1);
  });
});

describe("letter correction CRLF normalisation", () => {
  it("refuses a correction whose body matches the stored text with browser CRLF line breaks", async () => {
    const body = clearDraftMark(LETTER_STARTER.surat_keterangan);
    const tpl = await as(who.FH, (db) => saveTemplate(db, key(), null, { kind: "letter", letterType: "surat_keterangan", name: "Surat CRLF", body, paper: "a4" }));
    const { letterId } = await as(who.DOC, (db) => createLetter(db, key(), visitId, tpl.versionId));
    const draft = await as(who.DOC, (db) => getLetter(db, letterId));
    await as(who.DOC, (db) => saveLetter(db, key(), letterId, draft.body.replace(/\[isi: [^\]]*\]/g, "sudah ditulis")));
    await as(who.DOC, (db) => signLetter(db, key(), letterId, stepUpForTests()));
    const signed = await as(who.DOC, (db) => getLetter(db, letterId));
    expect(signed.body).toContain("\n");
    const crlf = signed.body.replace(/\n/g, "\r\n");
    const res = await correctLetterAction({}, post(who.DOC, { letter: letterId, body: crlf, reason: "Tidak ada perubahan", seen: "1", totp_code: "" }));
    expect(res.error).toBe("Isi koreksi sama dengan versi sekarang.");
    expect((await as(who.DOC, (db) => getLetter(db, letterId))).versions).toHaveLength(1);
  });
});
