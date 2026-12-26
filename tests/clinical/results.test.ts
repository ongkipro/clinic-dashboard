// CF-11 (0563): Hasil Perawatan. One picture of two photos: kept only with the patient's consent to it, gone from every list and download when the consent is withdrawn, the
// day has passed, a photo is removed or the picture is stopped; never under 18, never intimate; the download off until the owner opens it, and each one names its place.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMedia, removeMedia, setMediaArea } from "../../src/modules/clinical/media/media";
import { addResult, resultDown, resultPage, resultPicture, type ResultInput, resultsShown, stopResult, takeResult } from "../../src/modules/clinical/results/results";
import { byTreatment, type ResultPicture } from "../../src/modules/clinical/results/words";
import { currentText, grantConsent, publishConsentText, withdrawConsent } from "../../src/modules/patients/consents/consents";
import { changeSetting } from "../../src/modules/settings/settings";
import { key, type P, roomWorld, why, type World } from "../treatment/room-world";
import { jpeg } from "../support/jpeg";
import { grantPhotoConsent } from "../support/photo-consent";
import { png } from "./media-world";

let w: World;
let salt = 0;
const day = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const PIC = jpeg(1532, 1128);
beforeAll(async () => {
  w = await roomWorld();
  await w.as(w.OWN, (db) => publishConsentText(db, { purpose: "publication", body: "Teks publikasi uji" }));
}, 300_000);
afterAll(async () => { await w?.close(); });

/** A patient with a finished facial and two face photos, the first 60 days older. */
async function pair(born?: string) {
  const r = await w.ready([w.facial]);
  if (born) await w.guardOff("patients", () => w.h.admin.query(`update patients set birth_date = $2 where id = $1`, [r.pid, born]));
  await grantPhotoConsent(w.h.admin, w.A.tenantId, r.pid);
  const shot = async () => (await w.as(w.DOC, (db) => addMedia(db, key(), { visitId: r.visit, kind: "photo", angle: "depan", fileName: "foto.png", bytes: png(800, 1000, ++salt + 9000), area: "face" }))).mediaId;
  const before = await shot();
  await w.h.admin.query(`alter table clinical_media disable trigger user`);
  await w.h.admin.query(`update clinical_media set taken_at = taken_at - interval '60 days' where id = $1`, [before]);
  await w.h.admin.query(`alter table clinical_media enable trigger user`);
  await w.finish(w.NUR, await w.start(w.NUR, r.visit, r.items[0]));
  const after = await shot();
  const item = (await w.h.admin.query(`select item_id from catalog_versions where id = $1`, [w.facial])).rows[0].item_id as string;
  return { ...r, before, after, item };
}
type Pair = Awaited<ReturnType<typeof pair>>;
const allow = (pid: string) => w.as(w.BC, async (db) => {
  const t = await currentText(db, "publication");
  const g = await grantConsent(db, key(), { patientId: pid, purpose: "publication", textId: t!.id, channel: "in_person" });
  return g.ok ? g.consentId : Promise.reject(new Error(g.code));
});
const input = (x: Pair, o: Partial<ResultInput> = {}): ResultInput => ({ before: x.before, after: x.after, itemId: x.item, eyesCovered: true, places: ["social"], endsOn: day(90), agreed: true, ...o });
const add = (x: Pair, o: Partial<ResultInput> = {}, p: P = w.BC, k = key()) => w.as(p, (db) => addResult(db, k, x.pid, input(x, o), PIC));
const shown = async (p: P = w.BC) => (await w.as(p, (db) => resultsShown(db))).open.map((r) => r.id);
const get = (id: string, use: string | null = null, p: P = w.BC) => why(w.as(p, (db) => resultPicture(db, id, use)));
const download = (on: boolean) => w.as(w.OWN, (db) => changeSetting(db, { key: "SET-53", branchId: null, value: { aktif: on } as never, reason: "Uji unduhan" }));

describe("Hasil Perawatan", () => {
  it("without consent nothing is kept; with it the picture stands in the list of every branch, without a name; a second press keeps one", async () => {
    const x = await pair();
    expect(await w.as(w.BC, (db) => resultPage(db, x.pid, x.before, x.after))).toMatchObject({ consent: false, barrier: null, pictures: [], treatments: [{ id: x.item, name: "Facial Dasar" }], clinic: "Cabang R1" });
    expect(await why(add(x))).toBe("ERR_VERSION_CONFLICT:no_consent");
    await allow(x.pid);
    const k = key();
    const { resultId } = await add(x, {}, w.BC, k);
    expect(await add(x, {}, w.BC, k)).toMatchObject({ resultId, replayed: true });
    const d = await w.as(w.DOC2, (db) => resultsShown(db));
    expect(d.open.map((r) => r.id)).toEqual([resultId]);
    expect(d.open[0]).toMatchObject({ treatment: "Facial Dasar", places: ["social"], eyes_covered: true, width: 1532, height: 1128, ends_on: day(90) });
    expect(JSON.stringify(d)).not.toContain("Pasien Ruang");
    expect(JSON.stringify(d.open)).not.toContain(x.pid);
    expect((await w.as(w.DOC2, (db) => resultPicture(db, resultId))).equals(PIC)).toBe(true);
    expect((await w.h.admin.query(`select body from idempotency_keys where command = 'result_add'`).catch(() => ({ rows: [] }))).rows.every((r) => !JSON.stringify(r).includes(PIC.toString("base64").slice(0, 40)))).toBe(true);
  });

  it("wrong input names itself", async () => {
    const x = await pair();
    await allow(x.pid);
    expect(await why(add(x, { agreed: false }))).toBe("ERR_INVALID_INPUT:agreed");
    expect(await why(add(x, { endsOn: day(0) }))).toBe("ERR_INVALID_INPUT:ends_on");
    expect(await why(add(x, { endsOn: day(6 * 366) }))).toBe("ERR_INVALID_INPUT:ends_on");
    expect(await why(add(x, { places: ["tv" as never] }))).toBe("ERR_INVALID_INPUT:places");
    expect(await why(add(x, { before: x.after, after: x.before }))).toBe("ERR_INVALID_INPUT:photo_order");
    expect(await why(add(x, { after: x.before }))).toMatch(/^ERR_NOT_FOUND/);
    const laser = (await w.h.admin.query(`select item_id from catalog_versions where id = $1`, [w.laser])).rows[0].item_id;
    expect(await why(add(x, { itemId: laser }))).toBe("ERR_INVALID_INPUT:treatment"); // never done for her
    for (const bytes of [png(900, 900), Buffer.from("x"), Buffer.alloc(0)]) expect(await why(w.as(w.BC, (db) => addResult(db, key(), x.pid, input(x), bytes)))).toBe("ERR_INVALID_INPUT:picture");
    const other = await pair();
    expect(await why(add(x, { after: other.after }))).toMatch(/^ERR_NOT_FOUND/); // a photo of somebody else
  });

  it("download: off first; then only for an agreed place, named; ten minutes, the same person", async () => {
    const x = await pair();
    await allow(x.pid);
    const { resultId } = await add(x);
    const take = (o: { place?: string; note?: string } = {}, p: P = w.BC, k = key()) => w.as(p, (db) => takeResult(db, k, resultId, (o.place ?? "social") as never, o.note ?? "Instagram klinik"));
    expect(await why(take())).toBe("ERR_FORBIDDEN:download_off");
    await download(true);
    try {
      expect(await why(take({ place: "website" }))).toBe("ERR_INVALID_INPUT:place");
      expect(await why(take({ note: "" }))).toBe("ERR_INVALID_INPUT:note");
      const k = key();
      const { useId } = await take({}, w.BC, k);
      expect(await take({}, w.BC, k)).toMatchObject({ useId, replayed: true });
      expect(await get(resultId, useId)).toBe("ok");
      expect(await get(resultId, useId, w.DOC)).toMatch(/^ERR_NOT_FOUND/);
      expect(await get(resultId, crypto.randomUUID())).toMatch(/^ERR_NOT_FOUND/);
      expect((await w.h.admin.query(`select count(*)::int as n from audit_events where object_id = $1 and action = 'media_download'`, [resultId])).rows[0].n).toBe(2);
    } finally { await download(false); }
  });

  it("withdrawn: gone at once for list, look and download, and the places stay named until someone wrote that it is down", async () => {
    const x = await pair();
    const consent = await allow(x.pid);
    const { resultId } = await add(x);
    await download(true);
    try {
      const { useId } = await w.as(w.DOC, (db) => takeResult(db, key(), resultId, "social", "Instagram klinik, 25 Desember"));
      expect((await w.as(w.BC, (db) => resultsShown(db))).down).toEqual([]);
      await w.as(w.FO, (db) => withdrawConsent(db, key(), { consentId: consent, channel: "in_person", reason: "Pasien berubah pikiran" }));
      expect(await shown()).not.toContain(resultId);
      expect(await get(resultId)).toMatch(/^ERR_NOT_FOUND/);
      expect(await get(resultId, useId, w.DOC)).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(w.as(w.BC, (db) => takeResult(db, key(), resultId, "social", "Lagi")))).toBe("ERR_VERSION_CONFLICT:picture_closed");
      const d = await w.as(w.BC, (db) => resultsShown(db));
      expect(d.down).toMatchObject([{ use_id: useId, note: "Instagram klinik, 25 Desember", closed: "withdrawn", patient_id: x.pid }]);
      // a new consent is a new answer: it does not bring the old picture back
      await allow(x.pid);
      expect(await shown()).not.toContain(resultId);
      await w.as(w.BC, (db) => resultDown(db, key(), useId));
      expect(await why(w.as(w.BC, (db) => resultDown(db, key(), useId)))).toBe("ERR_VERSION_CONFLICT:already_down");
      expect((await w.as(w.BC, (db) => resultsShown(db))).down).toEqual([]);
      expect((await w.as(w.BC, (db) => resultPage(db, x.pid))).pictures[0]).toMatchObject({ closed: "withdrawn", uses: [{ id: useId, down_by: expect.any(String) }] });
    } finally { await download(false); }
  });

  it("ended, stopped, a removed photo and a photo named intimate each close it", async () => {
    const make = async () => { const x = await pair(); await allow(x.pid); return { x, id: (await add(x)).resultId }; };
    const closed = async (x: Pair) => (await w.as(w.BC, (db) => resultPage(db, x.pid))).pictures[0].closed;
    const a = await make();
    await w.guardOff("result_pictures", () => w.h.admin.query(`update result_pictures set ends_on = $2 where id = $1`, [a.id, day(0)]));
    expect(await closed(a.x)).toBeNull(); // the last day counts
    await w.guardOff("result_pictures", () => w.h.admin.query(`update result_pictures set ends_on = $2 where id = $1`, [a.id, day(-1)]));
    expect(await closed(a.x)).toBe("ended");
    const b = await make();
    await w.as(w.DOC, (db) => stopResult(db, key(), b.id, "Pasien minta dihentikan"));
    expect(await closed(b.x)).toBe("stopped");
    expect(await why(w.as(w.DOC, (db) => stopResult(db, key(), b.id, "Sekali lagi")))).toBe("ERR_VERSION_CONFLICT:already_stopped");
    const c = await make();
    await w.as(w.DOC, (db) => removeMedia(db, key(), c.x.before, "Salah pasien"));
    expect(await closed(c.x)).toBe("photo_gone");
    const d = await make();
    await w.as(w.DOC, (db) => setMediaArea(db, key(), d.x.after, "intimate"));
    expect(await closed(d.x)).toBe("intimate");
    for (const id of [a.id, b.id, c.id, d.id]) { expect(await shown()).not.toContain(id); expect(await get(id)).toMatch(/^ERR_NOT_FOUND/); }
  });

  it("never under 18: not when the first photo was taken, not now, with a consent as well", async () => {
    const years = (n: number, d: number) => { const t = new Date(Date.now() + 7 * 3600_000 + d * 86_400_000); t.setUTCFullYear(t.getUTCFullYear() - n); return t.toISOString().slice(0, 10); };
    for (const born of [years(18, -30), years(17, 0)]) { // turned 18 between the photos; still 17
      const x = await pair(born);
      await allow(x.pid);
      expect((await w.as(w.DOC, (db) => resultPage(db, x.pid, x.before, x.after))).barrier).toBe("under_age");
      expect(await why(add(x, {}, w.DOC))).toBe("ERR_VERSION_CONFLICT:under_age");
    }
    const grown = await pair(years(18, -61));
    await allow(grown.pid);
    expect(await why(add(grown))).toBe("ok");
  });

  it("refused: other roles, a branch that never saw her, another clinic", async () => {
    const x = await pair();
    await allow(x.pid);
    const { resultId } = await add(x);
    for (const p of [w.NUR, w.TH, w.FO, w.MGR, w.OWN, w.PH]) {
      expect(await why(w.as(p, (db) => resultPage(db, x.pid))), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(w.as(p, (db) => resultsShown(db))), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await get(resultId, null, p), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    expect(await why(w.as(w.DOC2, (db) => resultPage(db, x.pid)))).toMatch(/^ERR_NOT_FOUND/);
    // the photos of another patient say nothing about her: not her age, not the area (outside review 019 of 25 December)
    const child = await pair(day(-12 * 365));
    expect((await w.as(w.DOC, (db) => resultPage(db, x.pid, child.before, child.after))).barrier).toBe("photo_gone");
    expect(await why(w.as(w.DOC2, (db) => stopResult(db, key(), resultId, "Cabang lain")))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(add(x, {}, w.DOC2))).toMatch(/^ERR_NOT_FOUND/);
    expect(await shown(w.BDOC)).toEqual([]);
    expect(await get(resultId, null, w.BDOC)).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.BDOC, (db) => stopResult(db, key(), resultId, "Klinik lain")))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.BDOC, (db) => takeResult(db, key(), resultId, "social", "Klinik lain")))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(add(x, {}, w.BDOC))).toMatch(/^ERR_NOT_FOUND/);
  });

  it("groups by treatment", () => {
    const p = (id: string, item_id: string) => ({ id, item_id, treatment: item_id }) as ResultPicture;
    expect(byTreatment([p("1", "a"), p("2", "a"), p("3", "b")]).map((g) => [g.name, g.pictures.length])).toEqual([["a", 2], ["b", 1]]);
  });
});
