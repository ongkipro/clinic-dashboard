// VW-4: the photo a patient sends by WhatsApp. Fetched once through the port (recorded or mock answers only, DEC-082), checked by its bytes, stored sealed,
// opened again from the store; refused for the wrong role, branch and clinic; gone together with the text of the chat. Plus VW-7: the count of
// sent messages per month, and VW-8: chat times in the zone of the branch. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { createCloudInboxPort, mediaAddress } from "../../src/modules/messaging/cloud/cloud";
import { inboundImage, inboundText, MOCK_PHOTO } from "../../src/modules/messaging/inbox/fixtures";
import { receiveMetaWebhook } from "../../src/modules/messaging/inbox/inbox";
import { isPhotoMessage, openMessagePhoto } from "../../src/modules/messaging/inbox/media";
import { mockInboxPort, mockMetaAppSecret, signMeta } from "../../src/modules/messaging/inbox/mock";
import { type InboxPort, MediaFetchError } from "../../src/modules/messaging/inbox/port";
import { mockWabaGraphPort } from "../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, messageCounts, revokeWaba, startWabaSignup } from "../../src/modules/messaging/waba/waba";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { decideContact, requestContactClearing } from "../../src/modules/privacy/contacts/contacts";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
vi.mock("server-only", () => ({}));

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string; meta: string; pn: string; wabaId: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing", "marketing", "central_cs"];
const key = () => crypto.randomUUID();
async function person(t: { tenantId: string; b1: string }, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`foto${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Foto ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
async function clinic(name: string, code: string): Promise<{ t: T; own: P }> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $2, 'Asia/Makassar', 'Jl. Uji') returning id`, [tenantId, c])).rows[0].id as string;
  const [b1, b2] = [await br("DPS"), await br("UBD")];
  const own = await person({ tenantId, b1 }, "owner");
  const g = mockWabaGraphPort();
  const { wabaId } = await as(own, (db) => startWabaSignup(db, key(), { onboardingChannel: "cloud_api" }));
  await as(own, (db) => completeWabaSignup(db, wabaId, code as never, { port: g }));
  const pn = `9${String(Date.now()).slice(-9)}${++n}`;
  await as(own, (db) => addWaNumber(db, key(), wabaId, { branchId: b1, phoneNumber: `+62811${4000000 + n}`, phoneNumberId: pn }, { port: g }));
  const meta = (await h.admin.query(`select meta_waba_id from waba_accounts where id = $1`, [wabaId])).rows[0].meta_waba_id as string;
  return { t: { tenantId, b1, b2, meta, pn, wabaId }, own };
}
async function photo(t: T, from: string, body: unknown = undefined) {
  const id = `wamid.FOTO${Date.now()}${++n}`;
  const raw = JSON.stringify(body ?? inboundImage({ wabaId: t.meta, phoneNumberId: t.pn }, { id, from, mediaId: `77${++n}00`, caption: "Ini kulit saya", at: Math.floor(Date.now() / 1000) }));
  expect((await receiveMetaWebhook(app, raw, signMeta(mockMetaAppSecret()!, raw))).status).toBe(200);
  return (await h.admin.query(`select m.id, m.conversation_id from messages m join conversations c on c.id = m.conversation_id where c.tenant_id = $1 and c.contact_wa_id = $2 order by m.created_at desc limit 1`,
    [t.tenantId, from])).rows[0] as { id: string; conversation_id: string };
}
/** A port that answers `give` and counts how often it was asked. */
const port = (give: () => Buffer | Promise<Buffer>): InboxPort & { asked: { mediaId: string; accessToken: string }[] } => {
  const asked: { mediaId: string; accessToken: string }[] = [];
  return { ...mockInboxPort(), asked, async fetchMedia(i) { asked.push(i); return give(); } };
};
const open = (p: P, id: string, pt: InboxPort) => openMessagePhoto((fn) => as(p, fn), id, { port: pt });
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const stored = async (id: string) => (await h.admin.query(`select * from message_media where message_id = $1`, [id])).rows;
const views = async (id: string) => (await h.admin.query(`select staff_id from audit_events where object_id = $1 and reason_code = 'message_photo_viewed'`, [id])).rows.map((r) => r.staff_id);

let A: T; let B: T; let OWN: P; let CS: P; let FO: P; let FO2: P; let DOC: P; let MKT: P; let BCS: P;
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 5)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 5 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  ({ t: A, own: OWN } = await clinic("PT Klinik Foto Sintetis", "code-verified"));
  B = (await clinic("PT Klinik Lain Foto", "code-verified-2")).t;
  CS = await person(A, "central_cs"); FO = await person(A, "fo_cashier"); FO2 = await person(A, "fo_cashier", A.b2); DOC = await person(A, "doctor"); MKT = await person(A, "marketing");
  BCS = await person(B, "central_cs");
}, 300_000);
afterAll(async () => { setKekRingForTests(undefined); await app?.end(); await owner?.end(); await h?.close(); });
beforeEach(() => { vi.stubGlobal("fetch", () => { throw new Error("network call in a test"); }); vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("messages sent per month (VW-7)", () => {
  it("counts the sent rows per Jakarta month and kind; not the queued, refused, received, phone-app or older ones, and not another clinic's", async () => {
    const chat = async (t: T, from: string) => {
      const { conversation_id } = await photo(t, from, inboundText({ wabaId: t.meta, phoneNumberId: t.pn }, { id: `wamid.HIT${Date.now()}${++n}`, from, text: "Halo", at: Math.floor(Date.now() / 1000) }));
      const [{ id: tpl }] = (await h.admin.query(`insert into wa_templates (tenant_id, waba_id, name, language, category, status, body, param_count, command_key)
        values ($1, $2, $3, 'id', 'utility', 'approved', 'Halo', 0, $4) returning id`, [t.tenantId, t.wabaId, `hitung_${n}`, `k-${key()}`])).rows;
      return { conversation_id, tpl };
    };
    const a = await chat(A, "6281400000091"); const b = await chat(B, "6281400000092");
    const month = (await h.admin.query(`select to_char(now() at time zone 'Asia/Jakarta', 'YYYY-MM') m, to_char((now() at time zone 'Asia/Jakarta') - interval '1 month', 'YYYY-MM') p`)).rows[0] as { m: string; p: string };
    const put = (t: T, c: { conversation_id: string; tpl: string }, category: string | null, status: string, sentAt: string | null, via = "cloud_api") => h.admin.query(
      `insert into messages (tenant_id, conversation_id, direction, sent_via, kind, template_id, template_category, provider_message_id, status, sent_at, author_staff_id, author_as, body_enc, body_dek_ref)
       select tenant_id, conversation_id, 'out', $3, case when $4::text is null then 'text' else 'template' end, case when $4::text is null then null else $5::uuid end, $4, 'wamid.HIT' || $6, $7, $8,
              case when $4::text is null and $3 = 'cloud_api' then $9::uuid end, case when $4::text is null and $3 = 'cloud_api' then 'central_cs' end,
              case when $4::text is null then body_enc end, case when $4::text is null then body_dek_ref end
         from messages where tenant_id = $1 and conversation_id = $2 and direction = 'in' limit 1`,
      [t.tenantId, c.conversation_id, via, category, c.tpl, `${Date.now()}${++n}`, status, sentAt, t === A ? CS.staffId : BCS.staffId]);
    const start = `${month.m}-01T00:00:00+07:00`;
    await put(A, a, "utility", "sent", start); await put(A, a, "utility", "delivered", start); await put(A, a, "utility", "read", start);
    await put(A, a, "marketing", "delivered", start); await put(A, a, null, "sent", start);
    await put(A, a, "utility", "sent", new Date(Date.parse(start) - 60_000).toISOString()); // 23.59 WIB on the last day of the month before
    await put(A, a, "utility", "queued", null); await put(A, a, "utility", "failed", start); await put(A, a, null, "sent", start, "business_app");
    await put(A, a, "utility", "sent", "2020-01-05T03:00:00Z");
    await put(B, b, "marketing", "sent", start);
    const mine = [
      { month: month.m, category: "marketing", sent: 1, delivered: 1 }, { month: month.m, category: "reply", sent: 1, delivered: 0 },
      { month: month.m, category: "utility", sent: 3, delivered: 2 }, { month: month.p, category: "utility", sent: 1, delivered: 0 },
    ];
    expect(await as(OWN, messageCounts)).toEqual(mine);
    expect(await as(MKT, messageCounts)).toEqual(mine);
    expect(await as(BCS, messageCounts)).toEqual([{ month: month.m, category: "marketing", sent: 1, delivered: 0 }]);
    expect(await why(as(DOC, messageCounts))).toMatch(/^ERR_FORBIDDEN/);
    await expect(app.query(`select * from wa_message_counts()`)).rejects.toThrow();
  });
});

describe("the photo of a message", () => {
  it("is fetched once, stored sealed, opened again from the store; every opening is written down", async () => {
    const m = await photo(A, "6281400000001");
    const p = port(() => MOCK_PHOTO);
    expect(await open(FO, m.id, p)).toEqual({ contentType: "image/png", bytes: MOCK_PHOTO });
    expect((await open(OWN, m.id, p)).bytes.equals(MOCK_PHOTO)).toBe(true);
    expect(p.asked).toHaveLength(1);
    const [row] = await stored(m.id);
    expect(row).toMatchObject({ content_type: "image/png", size_bytes: MOCK_PHOTO.length, stored_by: FO.staffId, stored_as: "fo_cashier" }); // the bytes decide the type, not the webhook's image/jpeg
    expect(row.sealed.includes(MOCK_PHOTO.subarray(0, 16))).toBe(false);
    expect((await views(m.id)).sort()).toEqual([FO.staffId, OWN.staffId].sort());
  });
  it("a stored photo of one message does not open under another", async () => {
    const [m, other] = [await photo(A, "6281400000002"), await photo(A, "6281400000002")];
    await open(FO, m.id, port(() => MOCK_PHOTO));
    await h.admin.query(`insert into message_media (tenant_id, message_id, content_type, size_bytes, sealed, stored_by, stored_as) select tenant_id, $2, content_type, size_bytes, sealed, stored_by, stored_as from message_media where message_id = $1`, [m.id, other.id]);
    expect(await why(open(FO, other.id, port(() => MOCK_PHOTO)))).toMatch(/^raw:object decryption failed/);
  });
  it.each([
    ["expired at Meta", () => { throw new MediaFetchError("expired"); }, "ERR_NOT_FOUND:media_expired"],
    ["too large at Meta", () => { throw new MediaFetchError("too_large"); }, "ERR_INVALID_INPUT:media_too_large"],
    ["no answer", () => { throw new Error("socket"); }, "ERR_NOT_AVAILABLE:media_unavailable"],
    ["more bytes than allowed", () => Buffer.concat([MOCK_PHOTO, Buffer.alloc(5_242_881)]), "ERR_INVALID_INPUT:media_too_large"],
    ["a page dressed as a photo", () => Buffer.from("<html><script>alert(1)</script></html>"), "ERR_INVALID_INPUT:media_type"],
    ["cut off on the way", () => MOCK_PHOTO.subarray(0, MOCK_PHOTO.length - 12), "ERR_NOT_AVAILABLE:media_cut"],
    ["a PDF dressed as a photo", () => Buffer.from("%PDF-1.7\n%%EOF\n"), "ERR_INVALID_INPUT:media_type"],
  ])("%s: refused, nothing stored, no opening written down", async (_n, give, code) => {
    const m = await photo(A, "6281400000003");
    expect(await why(open(FO, m.id, port(give as () => Buffer)))).toBe(code);
    expect(await stored(m.id)).toEqual([]);
    expect(await views(m.id)).toEqual([]);
  });
  it("only the readers of the chat, at its branch, in its clinic; a refusal never asks Meta", async () => {
    const m = await photo(A, "6281400000004");
    const p = port(() => MOCK_PHOTO);
    for (const x of [DOC, MKT]) expect(await why(open(x, m.id, p)), x.role).toMatch(/^ERR_FORBIDDEN/);
    for (const x of [FO2, BCS]) expect(await why(open(x, m.id, p)), x.role).toMatch(/^ERR_NOT_FOUND/);
    await open(CS, m.id, p); // stored now: the same refusals
    expect(await why(open(DOC, m.id, p))).toMatch(/^ERR_FORBIDDEN/);
    for (const x of [FO2, BCS]) expect(await why(open(x, m.id, p)), x.role).toMatch(/^ERR_NOT_FOUND/);
    expect(p.asked).toHaveLength(1);
    expect(p.asked[0].accessToken.length).toBeGreaterThan(8);
    expect(await as(FO, (db) => db.query(`select 1 from message_media`)).then(() => "ok", (e) => e.code)).toBe("42501"); // never past the definers
  });
  it("a text, or a document, is no photo", async () => {
    const t = await photo(A, "6281400000005", inboundText({ wabaId: A.meta, phoneNumberId: A.pn }, { id: `wamid.T${Date.now()}`, from: "6281400000005", text: "Halo", at: Math.floor(Date.now() / 1000) }));
    expect(await why(open(FO, t.id, port(() => MOCK_PHOTO)))).toMatch(/^ERR_NOT_FOUND/);
    expect([isPhotoMessage({ kind: "media", media_mime_type: "image/jpeg" }), isPhotoMessage({ kind: "media", media_mime_type: "application/pdf" }), isPhotoMessage({ kind: "media", media_mime_type: null }), isPhotoMessage({ kind: "text", media_mime_type: null })])
      .toEqual([true, false, false, false]);
  });
  it("the mock never stands in for WhatsApp in production", async () => {
    const m = await photo(A, "6281400000006");
    process.env.DEPLOY_ENV = "production";
    try { expect(await why(openMessagePhoto((fn) => as(FO, fn), m.id))).toBe("ERR_NOT_AVAILABLE:live_graph_not_configured"); } finally { process.env.DEPLOY_ENV = "local"; }
    expect(await stored(m.id)).toEqual([]);
  });
  it("clearing the person clears the photo with the text; a stored photo is otherwise never changed or removed", async () => {
    const m = await photo(A, "6281400000007");
    await open(FO, m.id, port(() => MOCK_PHOTO));
    expect(await h.admin.query(`delete from message_media where message_id = $1`, [m.id]).then(() => "ok", (e) => e.code)).toBe("42501");
    expect(await h.admin.query(`update message_media set stored_as = 'owner' where message_id = $1`, [m.id]).then(() => "ok", (e) => e.code)).toBe("42501");
    const id = await as(CS, (db) => requestContactClearing(db, key(), { kind: "erase", conversationId: m.conversation_id, askedAt: new Date(Date.now() - 60_000) }));
    expect(await as(OWN, (db) => decideContact(db, key(), id, { state: "cleared", method: "message_from_number", told: "whatsapp", nothingOpen: true } as never))).toBe("cleared");
    expect(await stored(m.id)).toEqual([]);
    expect(await why(open(FO, m.id, port(() => MOCK_PHOTO)))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("an ended link: what was stored still opens, the rest says why not", async () => {
    const [had, not] = [await photo(A, "6281400000008"), await photo(A, "6281400000009")];
    await open(FO, had.id, port(() => MOCK_PHOTO));
    await as(OWN, (db) => revokeWaba(db, A.wabaId, "owner_request"));
    const p = port(() => MOCK_PHOTO);
    expect((await open(FO, had.id, p)).bytes.equals(MOCK_PHOTO)).toBe(true);
    expect(await why(open(FO, not.id, p))).toBe("ERR_NOT_AVAILABLE:media_unlinked");
    expect(p.asked).toHaveLength(0);
  });
});

describe("the Cloud adapter (recorded answers)", () => {
  const ASK = { mediaId: "1234567890", phoneNumberId: "100000000000001", accessToken: "EAAG-sintetis", maxBytes: 1000 };
  const answers = (...xs: Response[]) => {
    const calls: { url: string; init: RequestInit }[] = [];
    return { calls, port: createCloudInboxPort({ graphVersion: "v21.0" }, (async (url: string, init: RequestInit) => { calls.push({ url, init }); return xs.shift()!; }) as unknown as typeof fetch) };
  };
  const about = (o: object = {}) => Response.json({ messaging_product: "whatsapp", url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1&ext=2&hash=x", mime_type: "image/jpeg", file_size: 3, id: "1234567890", ...o });
  const reason = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof MediaFetchError ? e.why : String(e)));
  it("asks the id for its address, then the address for the bytes, both with the clinic's token", async () => {
    const r = answers(about(), new Response(new Uint8Array([1, 2, 3])));
    expect([...(await r.port.fetchMedia(ASK))]).toEqual([1, 2, 3]);
    expect(r.calls.map((c) => c.url)).toEqual(["https://graph.facebook.com/v21.0/1234567890?phone_number_id=100000000000001", "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1&ext=2&hash=x"]);
    for (const c of r.calls) expect(c.init).toMatchObject({ redirect: "error", headers: { authorization: "Bearer EAAG-sintetis" } });
  });
  it("the token goes to Meta's own hosts only", async () => {
    for (const url of ["https://evil.test/x", "http://lookaside.fbsbx.com/x", "https://lookaside.fbsbx.com.evil.test/x", "https://user@lookaside.fbsbx.com/x", "https://lookaside.fbsbx.com:8443/x", "https://evilfbsbx.com/x", "https://127.0.0.1/x", 7, null]) {
      expect(mediaAddress(url), String(url)).toBeNull();
      const r = answers(about({ url }));
      expect(await reason(r.port.fetchMedia(ASK)), String(url)).toBe("unavailable");
      expect(r.calls).toHaveLength(1);
    }
  });
  it("expired, too large (said or not), and no answer are told apart", async () => {
    expect(await reason(answers(Response.json({ error: {} }, { status: 404 })).port.fetchMedia(ASK))).toBe("expired");
    expect(await reason(answers(Response.json({ error: {} }, { status: 400 })).port.fetchMedia(ASK))).toBe("expired");
    expect(await reason(answers(Response.json({ error: {} }, { status: 401 })).port.fetchMedia(ASK))).toBe("unavailable");
    expect(await reason(answers(about({ file_size: 1001 })).port.fetchMedia(ASK))).toBe("too_large");
    expect(await reason(answers(about(), new Response(new Uint8Array(1001))).port.fetchMedia(ASK))).toBe("too_large");
    expect(await reason(answers(about(), new Response(null, { status: 500 })).port.fetchMedia(ASK))).toBe("unavailable");
  });
});

describe("times in the zone of the branch (VW-8)", () => {
  it("a WITA branch reads its own clock and day; without a branch it is Jakarta", async () => {
    const { branchZones } = await import("../../src/app/(app)/active-zone");
    const { dayOf, shortTime } = await import("../../src/app/(app)/pesan/labels");
    const zoneOf = await as(CS, (db) => branchZones(db));
    expect([zoneOf(A.b1), zoneOf(null), zoneOf(B.b1)]).toEqual(["Asia/Makassar", "Asia/Jakarta", "Asia/Jakarta"]);
    const at = "2026-12-24T16:30:00Z"; // 23.30 WIB on the 24th, 00.30 WITA on the 25th
    const now = "2026-12-24T17:30:00Z";
    expect([shortTime(at, now, zoneOf(A.b1)), dayOf(at, now, zoneOf(A.b1))]).toEqual(["00.30", "Hari ini"]);
    expect([shortTime(at, now, "Asia/Jakarta"), dayOf(at, now, "Asia/Jakarta")]).toEqual(["Kemarin", "Kemarin"]);
  });
});
