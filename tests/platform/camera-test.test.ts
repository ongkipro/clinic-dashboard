// The camera test (/saya/uji-kamera, DEC-438): open on staging and in local runs alone, and only there may a page of ours ask for the camera. A photo sent
// again is kept once, only its sender reads it, and what is no whole, clean picture is refused. No database: only the session is stubbed. Made-up pictures.
// In a browser, with a camera that is played: tests/ui/uji-kamera.spec.ts.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cur = vi.hoisted(() => ({ ctx: null as { tenantId: string; staffId: string } | null }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: vi.fn(async () => (cur.ctx ? { kind: "ok", active: { context: cur.ctx } } : { kind: "redirect", to: "/masuk" })) }));

const { CAMERA_TEST, cameraTestOpen } = await import("../../src/lib/camera-test");
const { GET, POST } = await import("../../src/app/(app)/saya/uji-kamera/foto/[foto]/route");
const { HOURS, keep, mine, one, PER_PERSON } = await import("../../src/app/(app)/saya/uji-kamera/received");
const { proxy } = await import("../../src/proxy");

const uuid = () => crypto.randomUUID();
const person = (tenantId: string = uuid()) => ({ tenantId, staffId: uuid() });
/** A WebP of 640 x 480 without a picture in it: enough for the checks of the server. `mark` makes it another photo. */
function webp(mark = 0, extra?: string, size = 32): Buffer {
  const chunk = (name: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.write(name, 0, "latin1");
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data]);
  };
  const picture = Buffer.alloc(10 + size, mark);
  picture.set([0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a]);
  picture.writeUInt16LE(640, 6);
  picture.writeUInt16LE(480, 8);
  const body = Buffer.concat([Buffer.from("WEBP"), chunk("VP8 ", picture), ...(extra ? [chunk(extra, Buffer.alloc(8))] : [])]);
  return Buffer.concat([chunk("RIFF", body)]);
}
const at = (id: string) => ({ params: Promise.resolve({ foto: id }) });
const url = (id: string) => `http://app.localhost${CAMERA_TEST}/foto/${id}`;
const post = (id: string, body: Buffer, headers: Record<string, string> = { origin: "http://app.localhost" }) =>
  POST(new NextRequest(url(id), { method: "POST", body: new Uint8Array(body), headers: { host: "app.localhost", ...headers } }), at(id));
const get = (id: string) => GET(new NextRequest(url(id)), at(id));

beforeEach(() => {
  for (const [k, v] of Object.entries({ APP_HOST: "app.localhost", BOOKING_HOST: "booking.localhost", VENDOR_HOST: "vendor.localhost", DEPLOY_ENV: "staging" })) vi.stubEnv(k, v);
  cur.ctx = person();
});
afterEach(() => vi.unstubAllEnvs());

describe("where the camera test is open", () => {
  it("on staging and in local runs alone", () => {
    expect(["staging", "local"].map(cameraTestOpen)).toEqual([true, true]);
    expect([undefined, "", "demo", "production", "Staging", "stagingx"].map(cameraTestOpen)).toEqual(Array(6).fill(false));
  });

  it("the route answers 404 everywhere else, to the sender of the photo too", async () => {
    const id = uuid();
    expect((await post(id, webp())).status).toBe(201);
    for (const env of ["production", "demo", undefined]) {
      vi.stubEnv("DEPLOY_ENV", env);
      expect((await get(id)).status).toBe(404);
      expect((await post(uuid(), webp())).status).toBe(404);
    }
  });

  it("only its own address may ask for the camera, and only on the staff host", async () => {
    const policy = async (path: string, host = "app.localhost") => {
      const r = await proxy(new NextRequest(new URL(path, "http://edge.internal"), { headers: { host, accept: "text/html" } }));
      return r.headers.get("permissions-policy") ?? "";
    };
    expect(await policy(CAMERA_TEST)).toBe("camera=(self), microphone=(), geolocation=(), payment=(), usb=()");
    for (const path of ["/", "/saya", "/pemeriksaan", `${CAMERA_TEST}/foto/${uuid()}`, `${CAMERA_TEST}x`]) expect(await policy(path), path).toContain("camera=(),");
    expect(await policy(CAMERA_TEST, "vendor.localhost")).not.toContain("(self)");
    for (const env of ["production", "demo", undefined]) {
      vi.stubEnv("DEPLOY_ENV", env);
      expect(await policy(CAMERA_TEST), String(env)).toContain("camera=(),");
    }
  });
});

describe("a photo that arrives", () => {
  it("is kept once, however often it is sent; another photo under its number is refused", async () => {
    const id = uuid();
    const first = await post(id, webp(1));
    expect([first.status, await first.json()]).toEqual([201, { bytes: webp(1).length, width: 640, height: 480, arrivals: 1 }]);
    const again = await post(id.toUpperCase(), webp(1));
    expect([again.status, (await again.json()).arrivals]).toEqual([200, 2]);
    expect((await post(id, webp(2))).status).toBe(409);
    expect(mine(cur.ctx!).map((p) => [p.id, p.arrivals])).toEqual([[id, 2]]);
  });

  it("is read by its sender alone: not by another member of staff, another clinic or without a session", async () => {
    const sender = cur.ctx!;
    const id = uuid();
    await post(id, webp(3));
    const own = await get(id);
    expect(own.status).toBe(200);
    expect(Buffer.from(await own.arrayBuffer()).equals(webp(3))).toBe(true);
    expect(["content-type", "cache-control", "x-content-type-options", "content-security-policy"].map((h) => own.headers.get(h))).toEqual(["image/webp", "private, no-store", "nosniff", "default-src 'none'; sandbox"]);
    for (const other of [person(sender.tenantId), { ...sender, tenantId: uuid() }, null]) {
      cur.ctx = other;
      expect((await get(id)).status).toBe(404);
      if (other) expect(mine(other)).toEqual([]);
    }
    // The same number from somebody else is a photo of their own and leaves the first as it was.
    cur.ctx = person();
    expect((await post(id, webp(4))).status).toBe(201);
    expect(one(sender, id)?.bytes.equals(webp(3))).toBe(true);
  });

  it("needs a session, our own page and a number", async () => {
    expect((await post(uuid(), webp(), { origin: "https://lain.example" })).status).toBe(403);
    expect((await post(uuid(), webp(), {})).status).toBe(403);
    expect((await post("bukan-nomor", webp())).status).toBe(400);
    cur.ctx = null;
    expect((await post(uuid(), webp())).status).toBe(401);
  });

  it("is refused when it is no whole picture, too large, or still holds the data of a camera", async () => {
    const whole = webp();
    for (const [what, bytes] of [["empty", Buffer.alloc(0)], ["words", Buffer.from("bukan foto")], ["a PDF", Buffer.from("%PDF-1.4\n%%EOF")], ["cut off", whole.subarray(0, whole.length - 4)], ["EXIF", webp(0, "EXIF")]] as const) {
      expect((await post(uuid(), bytes)).status, what).toBe(422);
    }
    expect((await post(uuid(), webp(0, undefined, 5_242_880))).status).toBe(413);
    expect(mine(cur.ctx!)).toEqual([]);
  });
});

describe("what the server holds", () => {
  const photo = (mark: number, size?: number) => ({ id: uuid(), bytes: webp(mark, undefined, size), contentType: "image/webp", width: 640, height: 480 });

  it("the newest photos of a person, for two hours", () => {
    const o = person();
    const t = Date.now();
    const sent = Array.from({ length: PER_PERSON + 2 }, (_, i) => photo(i));
    for (const p of sent) keep(o, p, t);
    expect(mine(o, t).map((p) => p.id)).toEqual(sent.slice(2).map((p) => p.id).reverse());
    expect(mine(o, t + HOURS * 3_600_000)).toHaveLength(PER_PERSON);
    expect(mine(o, t + HOURS * 3_600_000 + 1)).toEqual([]);
  });

  it("at most 64 MB for everybody together: the oldest gives way", () => {
    const people = [person(), person()];
    const t = Date.now();
    const sent = Array.from({ length: 16 }, (_, i) => ({ o: people[i % 2], p: photo(i, 5_000_000) }));
    for (const { o, p } of sent) keep(o, p, t);
    expect(one(people[0], sent[0].p.id, t)).toBeUndefined();
    expect(one(people[1], sent[15].p.id, t)).toBeDefined();
    const total = people.flatMap((o) => mine(o, t)).reduce((n, p) => n + p.bytes.length, 0);
    expect(total).toBeLessThanOrEqual(64 * 1024 * 1024);
  });
});
