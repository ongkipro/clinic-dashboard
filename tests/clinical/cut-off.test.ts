// A picture that stops before its end is refused wherever a clinical picture comes in, before anything is written. What a phone leaves behind the end stays: a clinical
// original is stored as it came. A cut-off file from before this check still opens. Synthetic files only.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addComplaintPhoto } from "../../src/modules/clinical/complaints/followed";
import { captureConsent } from "../../src/modules/clinical/consent/consent";
import { refuseTreatment } from "../../src/modules/clinical/consent/refusal";
import { signWithdrawal } from "../../src/modules/clinical/consent/rules";
import { addMedia, issueToken, redeemToken } from "../../src/modules/clinical/media/media";
import { dbMediaStore } from "../../src/modules/clinical/media/store";
import { sendCheck } from "../../src/modules/clinical/online/checks";
import { addResult } from "../../src/modules/clinical/results/results";
import { jpeg } from "../support/jpeg";
import { type P, pdf, png, type T, webpLossy, world, type World } from "./media-world";

const key = () => crypto.randomUUID();
const why = (f: () => Promise<unknown>) => (async () => f())().then(() => "ok", (e: { code?: string; reason?: string; message?: string }) => (e.reason ? `${e.code}:${e.reason}` : String(e.message)));
const half = (b: Buffer, n = 4) => b.subarray(0, b.length - n);
const none = null as never; // no database: a refusal comes before the first query

describe("refused before the database", () => {
  it.each([["PNG", half(png(640, 480), 12)], ["JPEG", half(jpeg(640, 480), 2)], ["PNG in its data", half(png(640, 480, 500), 300)]])("%s", async (_, cut) => {
    const visitId = key();
    expect(await why(() => addMedia(none, key(), { visitId, kind: "photo", angle: "depan", fileName: "f", bytes: cut }))).toBe("ERR_INVALID_INPUT:cut");
    expect(await why(() => addMedia(none, key(), { visitId, kind: "photo", angle: "depan", fileName: "f", bytes: png(640, 480), thumb: half(png(320, 240), 12) }))).toBe("ERR_INVALID_INPUT:cut");
    expect(await why(() => sendCheck(none, { token: "x", session: null } as never, key(), {} as never, [], [png(40, 30), cut]))).toBe("ERR_INVALID_INPUT:photo_cut");
    expect(await why(() => addComplaintPhoto(none, key(), key(), { bytes: cut, area: "face" }))).toBe("ERR_INVALID_INPUT:photo_cut");
  });
  it("the result picture and the signatures", async () => {
    const signature = half(png(640, 240), 12);
    expect(await why(() => addResult(none, key(), key(), {} as never, half(jpeg(800, 600), 2)))).toBe("ERR_INVALID_INPUT:picture_cut");
    expect(await why(() => captureConsent(none, key(), { visitId: key(), planId: key(), signer: "patient", expectedHash: "", signature }))).toBe("ERR_INVALID_INPUT:signature");
    expect(await why(() => refuseTreatment(none, key(), { visitId: key(), planId: key(), items: [], reason: "", signer: "patient", shown: "", signature }))).toBe("ERR_INVALID_INPUT:signature");
    expect(await why(() => signWithdrawal(none, key(), { consentId: key(), expectedHash: "", signature }))).toBe("ERR_INVALID_INPUT:signature");
  });
});

describe("stored", () => {
  let w: World;
  let A: T;
  let DOC: P;
  beforeAll(async () => {
    w = await world();
    A = await w.tenant();
    DOC = await w.person(A, "doctor", A.b1);
  }, 300_000);
  afterAll(async () => w?.close());
  const opened = async (id: string) => {
    const t = await w.as(DOC, (db) => issueToken(db, key(), id, "view", 60));
    return (await w.as(DOC, (db) => redeemToken(db, t.token))).bytes;
  };

  it("a photo with something behind its end keeps every byte; a PDF is not asked for an end", async () => {
    const visitId = await w.visit(A, await w.patient(A));
    const film = Buffer.from("MotionPhoto_Data\0\0\0\x18ftypmp42", "latin1");
    for (const bytes of [Buffer.concat([jpeg(640, 480), jpeg(64, 48), film]), Buffer.concat([png(640, 480), film]), Buffer.concat([webpLossy(640, 480), film])]) {
      const { mediaId } = await w.as(DOC, (db) => addMedia(db, key(), { visitId, kind: "photo", angle: "depan", fileName: "ponsel", bytes }));
      expect((await opened(mediaId)).equals(bytes)).toBe(true);
    }
    expect(await why(() => w.as(DOC, (db) => addMedia(db, key(), { visitId, kind: "document", fileName: "surat.pdf", bytes: half(pdf(), 6) })))).toBe("ok");
  });
  it("a cut-off photo from before still opens", async () => {
    const visitId = await w.visit(A, await w.patient(A));
    const bytes = half(png(640, 480), 12);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const id = await w.as(DOC, async (db) => {
      await dbMediaStore.put(db, { sha256, contentType: "image/png", bytes });
      return (await db.query(`select media_add($1, $2::jsonb) r`, [visitId, JSON.stringify({ kind: "photo", sha256, content_type: "image/png", size_bytes: bytes.length, file_name: "lama.png", angle: "depan", width: 640, height: 480 })])).rows[0].r as string;
    });
    expect((await opened(id)).equals(bytes)).toBe(true);
  });
});
