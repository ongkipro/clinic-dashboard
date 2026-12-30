// HYG-AUDIT-43 Foto & Bandingkan pure helpers: grouping by angle (protocol order, newest first, the 12 newest shown), the default compare
// pair (earliest and latest of one angle), the next angle of a series, and the host paths an action may revalidate.
import { describe, expect, it } from "vitest";
import { ANGLE_LABEL, defaultPair, documentDate, groupByAngle, HOST_PATH, isPhoto, nextAngle, type Photo, photoBefore } from "../../src/app/(app)/pemeriksaan/_media/labels";
import { PHOTO_ANGLES } from "../../src/modules/clinical/schema";

let n = 0;
const photo = (angle: Photo["angle"], day: number): Photo => ({
  id: `00000000-0000-7000-8000-${String(++n).padStart(12, "0")}`, visit_id: "v", branch_id: "b", kind: "photo", angle, content_type: "image/webp",
  size_bytes: 10, width: 2048, height: 1536, file_name: "f.webp", taken_at: new Date(Date.UTC(2026, 10, day)).toISOString(), uploaded_by: "s", uploaded_as: "bc",
});

describe("groupByAngle", () => {
  it("groups in protocol order, newest first, and hides beyond the limit", () => {
    const xs = [photo("samping", 1), photo("depan", 2), photo("depan", 5), photo("dekat", 3), photo("samping", 4)];
    const { groups, hidden } = groupByAngle(xs);
    expect(groups.map((g) => g.angle)).toEqual(["depan", "samping", "dekat"]);
    expect(groups[0].photos.map((p) => p.taken_at.slice(8, 10))).toEqual(["05", "02"]);
    expect(hidden).toBe(0);
    const cut = groupByAngle(xs, 2);
    expect(cut.groups.map((g) => [g.angle, g.photos.length])).toEqual([["depan", 1], ["samping", 1]]);
    expect(cut.hidden).toBe(3);
    expect(groupByAngle([]).groups).toEqual([]);
  });
});

describe("defaultPair", () => {
  it("takes the earliest and latest of the newest photo's angle when it has two", () => {
    const a1 = photo("depan", 1); const a2 = photo("depan", 3); const a3 = photo("depan", 9); const b1 = photo("samping", 2);
    expect(defaultPair([b1, a2, a1, a3])).toEqual([a1, a3]);
  });
  it("falls back to another angle with two photos, else null", () => {
    const d = photo("depan", 10); const s1 = photo("samping", 1); const s2 = photo("samping", 4);
    expect(defaultPair([d, s1, s2])).toEqual([s1, s2]);
    expect(defaultPair([d, s1])).toBeNull();
    expect(defaultPair([])).toBeNull();
  });
  it("never sets a front view beside a 45 degree one, nor two areas beside each other (CW-4)", () => {
    expect(defaultPair([photo("depan", 9), photo("serong_45", 1)])).toBeNull();
    const face = { ...photo("dekat", 9), area: "face" as const }; const arm = { ...photo("dekat", 5), area: "body" as const }; const before = { ...photo("dekat", 1), area: "face" as const };
    expect(defaultPair([face, arm])).toBeNull();
    expect(defaultPair([face, arm, before])).toEqual([before, face]);
  });
});

describe("photoBefore", () => {
  it("gives the newest photo of the same angle and area, also one of today; never another area, a photo without an area, or one before an area is chosen", () => {
    const at = (angle: Photo["angle"], day: number, area?: Photo["area"]) => ({ ...photo(angle, day), area }) as Photo;
    const old = at("depan", 1, "face"); const now = at("depan", 5, "face"); const body = at("depan", 9, "body"); const side = at("samping", 8, "face"); const unnamed = at("depan", 10);
    const all = [old, now, body, side, unnamed];
    expect(photoBefore(all, "depan", "face")).toBe(now);
    expect(photoBefore(all, "depan", "body")).toBe(body);
    expect(photoBefore(all, "depan", "intimate")).toBeNull();
    expect(photoBefore(all, "atas", "face")).toBeNull();
    expect(photoBefore(all, "depan", "")).toBeNull();
  });
});

describe("nextAngle and guards", () => {
  it("walks the protocol and wraps", () => {
    expect(Object.keys(ANGLE_LABEL)).toEqual([...PHOTO_ANGLES]);
    expect(nextAngle("depan")).toBe("serong_45");
    expect(nextAngle("bawah")).toBe("dekat");
    expect(nextAngle("dekat")).toBe("depan");
  });
  it("isPhoto needs an angle and a size; HOST_PATH admits only the four hosts", () => {
    expect(isPhoto({ ...photo("depan", 1), kind: "document", angle: undefined } as never)).toBe(false);
    expect(isPhoto(photo("atas", 1))).toBe(true);
    const id = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
    for (const p of [`/pemeriksaan/${id}`, `/pendampingan/${id}`, `/pasien/${id}`, `/ruang/${id}`]) expect(HOST_PATH.test(p), p).toBe(true);
    for (const p of [`/kasir/${id}`, `/pasien/${id}/x`, "/pasien/abc", `//evil/${id}`]) expect(HOST_PATH.test(p), p).toBe(false);
  });
  it("documentDate rejects impossible dates and dates past today in the branch's time zone", () => {
    const late = new Date("2026-12-24T16:30:00Z"); // 23:30 WIB (24 Dec) / 00:30 WITA (25 Dec)
    expect(documentDate("2026-02-31", "Asia/Jakarta", late)).toBeNull();
    expect(documentDate("2026-12-25", "Asia/Jakarta", late)).toBeNull();
    expect(documentDate("2026-12-25", "Asia/Makassar", late)?.toISOString()).toBe("2026-12-25T05:00:00.000Z");
    expect(documentDate("2026-12-24", "Asia/Jakarta", new Date("2026-12-24T07:00:00Z"))?.toISOString()).toBe("2026-12-24T05:00:00.000Z");
    expect(documentDate("2026-12-25", "Asia/Jakarta", new Date("2026-12-24T07:00:00Z"))).toBeNull();
  });
});
