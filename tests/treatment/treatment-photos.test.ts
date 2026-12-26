// CF-5 and CW-10 (0506): photos before and after a treatment, also taken by the therapist; the mark, left and right; the PDF of a skin analyser. Rights per role,
// area, closed visit, consent and clinic.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMedia, compareMedia, listMedia, type MediaInput, type PhotoTreatment, removeMedia, setMediaMark, visitPhotos } from "../../src/modules/clinical/media/media";
import { defaultPair, isPhoto, missingPhotos, proposedMark } from "../../src/app/(app)/pemeriksaan/_media/labels";
import { pdf, png } from "../clinical/media-world";
import { grantPhotoConsent } from "../support/photo-consent";
import { key, type P, roomWorld, why, type World } from "./room-world";

let w: World;
let r: Awaited<ReturnType<World["ready"]>>;
let salt = 0;
beforeAll(async () => {
  w = await roomWorld();
  r = await w.ready([w.facial, w.laser]);
  await grantPhotoConsent(w.h.admin, w.A.tenantId, r.pid);
}, 180_000);
afterAll(async () => { await w?.close(); });

const photo = (visitId: string, o: Partial<MediaInput> = {}): MediaInput => ({ visitId, kind: "photo", angle: "depan", fileName: "foto.png", bytes: png(800, 1000, ++salt), area: "face", ...o });
const add = (p: P, m: MediaInput, k = key()) => w.as(p, (db) => addMedia(db, k, m));
const of = async (p: P, visit: string) => (await w.as(p, (db) => visitPhotos(db, visit))).treatments;

describe("a photo per treatment", () => {
  it("the therapist takes face photos of the open visit, marked with the treatment; a second press stores one", async () => {
    expect((await of(w.TH, r.visit)).map((t) => [t.name, t.state, t.before, t.after])).toEqual([["Facial Dasar", "waiting", 0, 0], ["Laser Toning", "waiting", 0, 0]]);
    expect(proposedMark(await of(w.TH, r.visit))).toEqual({ item: r.items[0], moment: "before" });
    const k = key();
    const m = photo(r.visit, { mark: { planItemId: r.items[0], moment: "before" } });
    const first = await add(w.TH, m, k);
    expect(await add(w.TH, m, k)).toMatchObject({ mediaId: first.mediaId, replayed: true });
    const ex = await w.start(w.TH, r.visit, r.items[0]);
    expect((await of(w.TH, r.visit))[0]).toMatchObject({ state: "running", before: 1 });
    await w.finish(w.TH, ex);
    expect(missingPhotos(await of(w.TH, r.visit))).toEqual(["Belum ada foto sesudah Facial Dasar."]);
    expect(proposedMark(await of(w.TH, r.visit))).toEqual({ item: r.items[0], moment: "after" });
    const after = await add(w.TH, photo(r.visit, { mark: { planItemId: r.items[0], moment: "after" } }));
    const rows = (await w.as(w.TH, (db) => listMedia(db, r.pid))).filter(isPhoto);
    expect(rows.map((x) => [x.moment, x.treatment, x.uploaded_as]).sort()).toEqual([["after", "Facial Dasar", "therapist"], ["before", "Facial Dasar", "therapist"]]);
    expect(defaultPair(rows)?.map((x) => x.id)).toEqual([first.mediaId, after.mediaId]);
  });

  it("the next visit offers what is still to be done, not the treatment of the earlier visit (0607)", async () => {
    const one = await w.ready([w.facial, w.laser]);
    await w.finish(w.TH, await w.start(w.TH, one.visit, one.items[0]));
    expect((await of(w.TH, one.visit)).map((t) => t.state).sort()).toEqual(["done", "waiting"]);
    await w.closeVisit(one.visit);
    const two = (await w.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.A.tenantId, w.A.b1, one.pid, w.FO.staffId])).rows[0].id as string;
    expect((await of(w.NUR, two)).map((t) => t.id)).toEqual([one.items[1]]);
    expect((await of(w.NUR, one.visit)).map((t) => t.id)).toEqual([one.items[0]]);
  });

  it("area: body only by the rule of the facility head, intimate never, no document for BC and therapist", async () => {
    const v = await w.ready([w.facial]);
    await grantPhotoConsent(w.h.admin, w.A.tenantId, v.pid);
    for (const p of [w.TH, w.BC]) {
      expect((await w.as(p, (db) => visitPhotos(db, v.visit))).areas).toEqual(["face"]);
      expect(await why(add(p, photo(v.visit, { area: "body" })))).toBe("ERR_FORBIDDEN:bc_face_only");
      expect(await why(add(p, photo(v.visit, { area: "intimate", intimate: { agreed: true, no_face: true, companion: "present" } })))).toBe("ERR_FORBIDDEN:bc_face_only");
      expect(await why(add(p, { visitId: v.visit, kind: "document", fileName: "Analisis kulit.pdf", bytes: pdf() }))).toMatch(/^ERR_FORBIDDEN/);
    }
    expect((await w.as(w.NUR, (db) => visitPhotos(db, v.visit))).areas).toEqual(["face", "body", "intimate"]);
    await w.h.admin.query(`insert into consent_rule_starts (tenant_id, branch_id, rule, starts_on, reason, set_by) values ($1, $2, 'bc_body_photos', (now() at time zone 'Asia/Jakarta')::date, 'Uji aturan', $3)`, [w.A.tenantId, w.A.b1, w.FH.staffId]);
    expect((await w.as(w.TH, (db) => visitPhotos(db, v.visit))).areas).toEqual(["face", "body"]);
    expect(await why(add(w.TH, photo(v.visit, { area: "body" })))).toBe("ok");
    expect(await why(add(w.TH, photo(v.visit, { area: "intimate", intimate: { agreed: true, no_face: true, companion: "present" } })))).toBe("ERR_FORBIDDEN:bc_face_only");
  });

  it("no consent, a closed visit, another branch, another clinic and another patient's treatment are refused", async () => {
    const v = await w.ready([w.facial]);
    expect(await why(add(w.TH, photo(v.visit)))).toBe("ERR_FORBIDDEN:no_photo_consent");
    await grantPhotoConsent(w.h.admin, w.A.tenantId, v.pid);
    expect(await why(add(w.TH, photo(v.visit, { mark: { planItemId: r.items[0], moment: "before" } })))).toBe("ERR_NOT_FOUND:treatment not found");
    expect(await why(add(w.NUR2, photo(v.visit)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(add(w.BNUR, photo(v.visit)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.BNUR, (db) => visitPhotos(db, v.visit)))).toMatch(/^ERR_NOT_FOUND/);
    const { mediaId } = await add(w.TH, photo(v.visit));
    expect(await why(w.as(w.BNUR, (db) => setMediaMark(db, key(), mediaId, { side: "left" })))).toMatch(/^ERR_NOT_FOUND/);
    await w.closeVisit(v.visit);
    expect(await why(add(w.TH, photo(v.visit)))).toBe("ERR_VERSION_CONFLICT:visit_closed");
    for (const p of [w.FO, w.PH, w.OWN]) expect(await why(w.as(p, (db) => visitPhotos(db, v.visit)))).toMatch(/^ERR_FORBIDDEN/);
  });

  it("the mark is corrected by who took the photo, a doctor or a nurse; only the mark changes; a therapist takes back an own photo", async () => {
    const v = await w.ready([w.facial, w.laser]);
    await grantPhotoConsent(w.h.admin, w.A.tenantId, v.pid);
    const { mediaId } = await add(w.TH, photo(v.visit, { angle: "samping", mark: { side: "left" } }));
    const mark = (p: P, m: Parameters<typeof setMediaMark>[3]) => why(w.as(p, (db) => setMediaMark(db, key(), mediaId, m)));
    expect(await mark(w.BC, { planItemId: v.items[0], moment: "before" })).toMatch(/^ERR_FORBIDDEN/);
    expect(await mark(w.TH, { planItemId: v.items[0], moment: "before", side: "left" })).toBe("ok");
    expect(await mark(w.NUR, { planItemId: v.items[1], moment: "after", side: "right" })).toBe("ok");
    expect((await w.as(w.DOC, (db) => listMedia(db, v.pid)))[0]).toMatchObject({ treatment: "Laser Toning", moment: "after", side: "right" });
    const right = await add(w.TH, photo(v.visit, { angle: "samping", mark: { side: "left" } }));
    expect((await w.as(w.DOC, (db) => compareMedia(db, mediaId, right.mediaId))).reasons).toContain("side_differs");
    await expect(w.h.admin.query(`update clinical_media set side = 'left', taken_at = now() where id = $1`, [mediaId])).rejects.toThrow();
    const nurse = await add(w.NUR, photo(v.visit));
    expect(await why(w.as(w.TH, (db) => removeMedia(db, key(), nurse.mediaId, "Bukan milik saya")))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.TH, (db) => removeMedia(db, key(), mediaId, "Foto buram")))).toBe("ok");
  });

  it("CW-10: a doctor or nurse files the PDF of the skin analyser with its name and date; a wrong type or a big file is refused", async () => {
    const v = await w.ready([w.facial], { bill: false });
    const doc = (o: Partial<MediaInput> = {}): MediaInput => ({ visitId: v.visit, kind: "document", fileName: "Analisis kulit.pdf", bytes: pdf(String(++salt)), takenAt: new Date("2026-11-02T05:00:00Z"), ...o });
    await add(w.NUR, doc());
    expect(await w.as(w.DOC, (db) => listMedia(db, v.pid))).toMatchObject([{ kind: "document", file_name: "Analisis kulit.pdf", content_type: "application/pdf" }]);
    expect(await w.as(w.BC, (db) => listMedia(db, v.pid))).toEqual([]);
    expect(await why(add(w.NUR, doc({ bytes: Buffer.from("bukan pdf") })))).toBe("ERR_INVALID_INPUT:type");
    expect(await why(add(w.NUR, doc({ bytes: Buffer.concat([pdf(), Buffer.alloc(5_242_881)]) })))).toBe("ERR_INVALID_INPUT:size");
  });
});

describe("the proposal", () => {
  const t = (o: Partial<PhotoTreatment>): PhotoTreatment => ({ id: "a", name: "A", state: "waiting", before: 0, after: 0, ...o });
  it("a finished treatment with a before and no after comes first, then the running one, then the one that waits", () => {
    expect(proposedMark([t({ state: "done", before: 1 }), t({ id: "b", state: "running" })])).toEqual({ item: "a", moment: "after" });
    expect(proposedMark([t({}), t({ id: "b", state: "running" })])).toEqual({ item: "b", moment: "before" });
    expect(proposedMark([t({}), t({ id: "b", state: "done" })])).toEqual({ item: "b", moment: "after" });
    expect(proposedMark([t({}), t({ id: "b", state: "done", after: 1 })])).toEqual({ item: "a", moment: "before" });
    expect(proposedMark([])).toBeNull();
    expect(missingPhotos([t({}), t({ id: "b", name: "B", state: "running" })])).toEqual(["Belum ada foto sebelum B."]);
  });
});
