// HYG-AUDIT-43 wave 9: the photo route (/pasien/foto/<id>) and the Foto & Bandingkan actions against a real database. The route issues
// and redeems a fresh token per load, so the database re-checks role, branch and removal and audits every load; any refusal is a bare
// 404. Upload is keyed (a replay stores nothing twice), refused without the clinical_photo consent and across tenants; removal needs the
// uploader and a reason and keeps the row. Only the request context and next/cache are stubbed (the session is resolved by the harness).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ActingContext } from "../../src/modules/org/identity";

const cur = vi.hoisted(() => ({ ctx: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("redirect"); }) }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => (cur.ctx ? { kind: "ok", active: { context: cur.ctx } } : { kind: "redirect", to: "/masuk" })),
  appPool: vi.fn(async () => cur.pool),
}));

const { GET } = await import("../../src/app/(app)/pasien/foto/[mediaId]/route");
const { compareAction, removeAction, uploadAction } = await import("../../src/app/(app)/pemeriksaan/_media/actions");
const { NO_CONSENT } = await import("../../src/app/(app)/pemeriksaan/_media/labels");
const { addMedia, removeMedia } = await import("../../src/modules/clinical/media/media");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { pdf, webpLossy, world } = await import("./media-world");

type W = Awaited<ReturnType<typeof world>>;
type P = Awaited<ReturnType<W["person"]>>;
let w: W;
let A: Awaited<ReturnType<W["tenant"]>>;
let B: Awaited<ReturnType<W["tenant"]>>;
let DOC: P; let BC: P; let BC2: P; let FO: P; let DOCB2: P; let BDOC: P;
let patient: string; let visit: string; let photo: string; let doc: string;
const full = webpLossy(2048, 1536, 32);
const thumb = webpLossy(480, 360, 4);
const key = () => crypto.randomUUID();

async function act(p: P) {
  cur.ctx = (await w.context(p)) as ActingContext;
}
async function get(id: string, q = "") {
  return GET(new Request(`http://localhost/pasien/foto/${id}${q}`), { params: Promise.resolve({ mediaId: id }) } as never);
}
const views = async (id: string) => (await w.audits(id)).filter((r) => r.action === "media_view").length;

beforeAll(async () => {
  w = await world();
  cur.pool = w.app;
  A = await w.tenant();
  B = await w.tenant();
  DOC = await w.person(A, "doctor", A.b1);
  BC = await w.person(A, "bc", A.b1);
  BC2 = await w.person(A, "bc", A.b1);
  FO = await w.person(A, "fo_cashier", A.b1);
  DOCB2 = await w.person(A, "doctor", A.b2);
  BDOC = await w.person(B, "doctor", B.b1);
  patient = await w.patient(A);
  visit = await w.visit(A, patient);
  photo = (await w.as(BC, (db) => addMedia(db, key(), { visitId: visit, kind: "photo", angle: "depan", fileName: "foto-depan.webp", bytes: full, thumb }))).mediaId;
  doc = (await w.as(DOC, (db) => addMedia(db, key(), { visitId: visit, kind: "document", fileName: "rujukan.pdf", bytes: pdf("rujukan") }))).mediaId;
}, 300_000);
afterAll(async () => w?.close());

describe("GET /pasien/foto/<id>", () => {
  it("serves the reader's photo with its stored type, private no-store, nosniff, inline; every load audited", async () => {
    await act(DOC);
    const before = await views(photo);
    const r = await get(photo);
    expect(r.status).toBe(200);
    expect(Buffer.from(await r.arrayBuffer()).equals(full)).toBe(true);
    expect(r.headers.get("content-type")).toBe("image/webp");
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-disposition")).toMatch(/^inline; filename="foto-depan\.webp"$/);
    const small = await get(photo, "?ukuran=kecil");
    expect(small.status).toBe(200);
    expect(Buffer.from(await small.arrayBuffer()).equals(thumb)).toBe(true);
    expect(await views(photo)).toBe(before + 2);
    // A BC reads photos too.
    await act(BC);
    expect((await get(photo, "?ukuran=kecil")).status).toBe(200);
    expect(await views(photo)).toBe(before + 3);
  });

  it("downloads with ?unduh=1 (media_download) and always sends a document as an attachment", async () => {
    await act(DOC);
    const r = await get(doc);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-disposition")).toMatch(/^attachment;/);
    const d = await get(photo, "?unduh=1");
    expect(d.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect((await w.audits(photo)).some((x) => x.action === "media_download" && x.reason_code === "media_downloaded")).toBe(true);
  });

  it("is a bare 404 for a foreign tenant, another branch, a non-clinical role, a BC on a document, a bad id or no session", async () => {
    for (const [who, id] of [[BDOC, photo], [DOCB2, photo], [FO, photo], [BC, doc]] as const) {
      await act(who);
      const r = await get(id);
      expect(r.status, who.role).toBe(404);
      expect(await r.text()).toBe("");
    }
    await act(DOC);
    expect((await get("bukan-id")).status).toBe(404);
    expect((await get(crypto.randomUUID())).status).toBe(404);
    cur.ctx = null;
    expect((await get(photo)).status).toBe(404);
  });

  it("is a 404 once the photo is removed (thumbnail too)", async () => {
    const id = (await w.as(BC, (db) => addMedia(db, key(), { visitId: visit, kind: "photo", angle: "samping", fileName: "f.webp", bytes: webpLossy(1200, 900, 7), thumb: webpLossy(480, 360, 7) }))).mediaId;
    await w.as(BC, (db) => removeMedia(db, key(), id, "Foto buram"));
    await act(DOC);
    expect((await get(id)).status).toBe(404);
    expect((await get(id, "?ukuran=kecil")).status).toBe(404);
  });

  it("reads are not gated by the clinical_photo consent (PRIV-1: care record; only new photos need it)", async () => {
    const p2 = await w.patient(A, "Pasien Menarik Persetujuan");
    const v2 = await w.visit(A, p2);
    const id = (await w.as(DOC, (db) => addMedia(db, key(), { visitId: v2, kind: "photo", angle: "depan", fileName: "f.webp", bytes: webpLossy(1600, 1200, 9) }))).mediaId;
    // The consent is withdrawn after the photo: the photo stays readable (future photos stop).
    await w.h.admin.query(`update consents set withdrawn_at = clock_timestamp(), withdrawn_by = granted_by, withdrawn_as = granted_as, withdraw_channel = 'in_person',
      withdraw_reason = 'Pasien menarik persetujuan' where patient_id = $1 and purpose = 'clinical_photo'`, [p2]);
    await act(DOC);
    expect((await get(id)).status).toBe(200);
  });

  // RATE-4 (RULES-BUILD P24, ACCESS-29)
  it("a page with 48 photos opens whole; the 61st load in a minute is a bare 429 that says when to come back; a colleague is not held up; a minute later it opens", async () => {
    const eager = await w.person(A, "doctor", A.b1); const colleague = await w.person(A, "nurse", A.b1);
    await act(eager);
    const page = await Promise.all(Array.from({ length: 48 }, () => get(photo, "?ukuran=kecil")));
    expect(page.map((r) => r.status)).toEqual(Array(48).fill(200));
    const more = await Promise.all(Array.from({ length: 16 }, () => get(photo)));
    expect(more.filter((r) => r.status === 200)).toHaveLength(12);
    const held = more.filter((r) => r.status === 429);
    expect(held).toHaveLength(4);
    expect([held[0].headers.get("retry-after"), held[0].headers.get("cache-control"), await held[0].text()]).toEqual(["60", "private, no-store", ""]);
    await act(colleague);
    expect((await get(photo)).status).toBe(200);
    await w.h.admin.query(`alter table media_tokens disable trigger user`);
    await w.h.admin.query(`update media_tokens set issued_at = issued_at - interval '1 minute', expires_at = expires_at - interval '1 minute' where staff_id = $1`, [eager.staffId]);
    await w.h.admin.query(`alter table media_tokens enable trigger user`);
    await act(eager);
    expect((await get(photo)).status).toBe(200);
  }, 120_000);
});

function uploadForm(p: P, k: string, o: { visit?: string; patient?: string; angle?: string; area?: string; full?: Buffer; thumb?: Buffer } = {}) {
  const f = new FormData();
  const c = renderedContext(cur.ctx as ActingContext);
  f.set("ctx_t", c.t); f.set("ctx_r", c.r); f.set("ctx_b", c.b);
  f.set("key", k);
  f.set("path", `/pemeriksaan/${o.visit ?? visit}`);
  f.set("visit", o.visit ?? visit);
  f.set("patient", o.patient ?? patient);
  f.set("angle", o.angle ?? "serong_45");
  f.set("area", o.area ?? "face"); // 0271: what the photo shows, asked for every photo
  f.set("full", new Blob([new Uint8Array(o.full ?? webpLossy(2048, 1536, 11))], { type: "image/webp" }), "foto.webp");
  f.set("thumb", new Blob([new Uint8Array(o.thumb ?? webpLossy(480, 360, 11))], { type: "image/webp" }), "kecil.webp");
  return f;
}
const rows = async (v: string) => Number((await w.h.admin.query(`select count(*) from clinical_media where visit_id = $1`, [v])).rows[0].count);

describe("Ambil Foto, Hapus Foto and Bandingkan actions", () => {
  it("stores a keyed photo once (a replay of the key adds nothing) and moves n after the answer", async () => {
    await act(DOC);
    const k = key();
    const n0 = await rows(visit);
    const s1 = await uploadAction({ n: 3 }, uploadForm(DOC, k));
    expect(s1).toEqual({ ok: "Foto tersimpan.", n: 4 });
    const s2 = await uploadAction({ n: 3 }, uploadForm(DOC, k));
    expect(s2.ok).toBe("Foto tersimpan.");
    expect(await rows(visit)).toBe(n0 + 1);
    const stored = (await w.h.admin.query(`select content_type, file_name, thumb_width from clinical_media where visit_id = $1 and angle = 'serong_45'`, [visit])).rows;
    expect(stored).toEqual([{ content_type: "image/webp", file_name: "foto-serong_45.webp", thumb_width: 480 }]);
  });

  it("refuses a photo whose area is not named or not known (nothing stored)", async () => {
    await act(DOC);
    const n0 = await rows(visit);
    for (const area of ["", "wajah"]) expect((await uploadAction({ n: 0 }, uploadForm(DOC, key(), { area }))).error, area).toBeTruthy();
    expect(await rows(visit)).toBe(n0);
  });

  it("three presses: a lost answer, a refusal before the database, the same photo again; one row (HYG-AUDIT-96)", async () => {
    await act(DOC);
    const before = await rows(visit);
    let [state, k] = [{ n: 0 } as { n?: number; error?: string; ok?: string }, key()];
    const press = async (area?: string, branch?: string) => {
      const f = uploadForm(DOC, k, { area });
      if (branch) f.set("ctx_b", branch);
      const s = await uploadAction(state, f);
      if (s.n !== state.n) k = key(); // the form remounts and draws a new key
      return (state = s);
    };
    await uploadAction(state, uploadForm(DOC, k)); // stored, but the answer is lost: the form still holds n and the key
    expect(await rows(visit)).toBe(before + 1);
    const refused = await press(undefined, A.b2);
    const again = await press();
    expect([await rows(visit), refused.error, again.ok]).toEqual([before + 1, expect.stringMatching(/berganti klinik, peran atau cabang/), "Foto tersimpan."]);
  });

  it("a key that stored a photo refuses another one in words; a key that stored nothing takes the changed answer", async () => {
    await act(DOC);
    const [n0, k] = [await rows(visit), key()];
    expect(await uploadAction({ n: 0 }, uploadForm(DOC, k, { area: "" }))).toMatchObject({ n: 0, error: expect.any(String) });
    expect((await uploadAction({ n: 0 }, uploadForm(DOC, k))).ok).toBe("Foto tersimpan.");
    const other = await uploadAction({ n: 0 }, uploadForm(DOC, k, { area: "body" }));
    expect([other.n, other.ok, other.error]).toEqual([0, undefined, expect.stringMatching(/isi lain/)]);
    expect(await rows(visit)).toBe(n0 + 1);
  });

  it("refuses without the clinical_photo consent (nothing stored, fresh key)", async () => {
    const p2 = await w.patient(A, "Pasien Belum Setuju", false);
    const v2 = await w.visit(A, p2);
    await act(BC);
    const s = await uploadAction({ n: 0 }, uploadForm(BC, key(), { visit: v2, patient: p2 }));
    expect(s).toEqual({ error: NO_CONSENT, n: 1 });
    expect(await rows(v2)).toBe(0);
  });

  it("a consent missing at insert time (withdrawn mid-upload, or a visit of another patient) shows the consent copy", async () => {
    const p2 = await w.patient(A, "Pasien Visit Lain", false);
    const v2 = await w.visit(A, p2);
    await act(DOC);
    // The form names a consented patient, the visit is p2's: consent_active passes, media_add refuses (no_photo_consent).
    const s = await uploadAction({ n: 0 }, uploadForm(DOC, key(), { visit: v2, patient }));
    expect(s).toEqual({ error: NO_CONSENT, n: 1 });
    expect(await rows(v2)).toBe(0);
  });

  it("refuses across tenants, a stale page and a role that cannot upload", async () => {
    await act(BDOC);
    const s = await uploadAction({ n: 0 }, uploadForm(BDOC, key()));
    expect(s.error).toBeDefined();
    expect(s.ok).toBeUndefined();
    await act(DOC);
    const stale = uploadForm(DOC, key());
    stale.set("ctx_b", A.b2);
    expect((await uploadAction({ n: 0 }, stale)).error).toMatch(/berganti klinik, peran atau cabang/);
    await act(FO);
    expect((await uploadAction({ n: 0 }, uploadForm(FO, key()))).error).toBeDefined();
    expect(Number((await w.h.admin.query(`select count(*) from clinical_media where tenant_id = $1`, [B.tenantId])).rows[0].count)).toBe(0);
  });

  it("removes only the uploader's photo, with a reason; the row and its history stay", async () => {
    const id = (await w.as(BC, (db) => addMedia(db, key(), { visitId: visit, kind: "photo", angle: "atas", fileName: "f.webp", bytes: webpLossy(1000, 750, 13) }))).mediaId;
    const form = (reason: string) => {
      const f = new FormData();
      const c = renderedContext(cur.ctx as ActingContext);
      f.set("ctx_t", c.t); f.set("ctx_r", c.r); f.set("ctx_b", c.b);
      f.set("key", key()); f.set("path", `/pendampingan/${visit}`); f.set("media", id); f.set("reason", reason);
      return f;
    };
    await act(BC2);
    expect((await removeAction({ n: 0 }, form("Bukan foto saya"))).error).toMatch(/tidak dapat mengubah foto/);
    await act(BC);
    expect((await removeAction({ n: 0 }, form("x"))).error).toMatch(/alasan/);
    expect(await removeAction({ n: 0 }, form("Salah sudut"))).toEqual({ ok: "Foto dihapus dari tampilan. Riwayatnya tetap tersimpan.", n: 1 });
    const r = (await w.h.admin.query(`select removed_reason, removed_as from clinical_media where id = $1`, [id])).rows[0];
    expect(r).toEqual({ removed_reason: "Salah sudut", removed_as: "bc" });
  });

  it("compares two photos with plain reasons, never a score", async () => {
    await act(DOC);
    const other = (await w.as(DOC, (db) => addMedia(db, key(), { visitId: visit, kind: "photo", angle: "dekat", fileName: "f.webp", bytes: webpLossy(900, 1600, 15) }))).mediaId;
    const f = new FormData();
    const c = renderedContext(cur.ctx as ActingContext);
    f.set("ctx_t", c.t); f.set("ctx_r", c.r); f.set("ctx_b", c.b); f.set("a", photo); f.set("b", other);
    const s = await compareAction({}, f);
    expect(s.result?.comparable).toBe(false);
    expect(s.result?.reasons).toEqual(expect.arrayContaining(["angle_differs", "aspect_differs", "time_too_close"]));
    expect(JSON.stringify(s)).not.toMatch(/score|percent/);
  });
});
