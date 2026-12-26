// A public address reads no more than its limit, also when the sender leaves the length header out (a chunked body).
import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { handleAftercarePost } from "../../src/app/api/v1/public/aftercare/handler";
import { handleScorePost } from "../../src/app/api/v1/public/aftercare/nilai/handler";
import { handlePixelConsentPost } from "../../src/app/api/v1/public/pixel-consent/handler";
import { limitedBody } from "../../src/lib/limited-body";
import { hostDb, hostOf, originOf } from "../public/clinic-host";

const env = { DEPLOY_ENV: "local", BOOKING_HOST: "booking.test" };
function endless(host: string, origin: string, type: string) {
  const given = { parts: 0, stopped: false };
  const body = new ReadableStream<Uint8Array>({
    pull: (c) => { if (++given.parts > 1000) c.close(); else c.enqueue(new Uint8Array(16 * 1024).fill(97)); },
    cancel: () => { given.stopped = true; },
  });
  return { given, request: new NextRequest(`http://${host}/x`, { method: "POST", body, duplex: "half", headers: { host, origin, "content-type": type } }) };
}
const slug = "klinik-a";
it.each([
  ["aftercare", "booking.test", "http://booking.test", "application/json", (r: NextRequest) => handleAftercarePost(r, null as never, { env })],
  ["nilai", "booking.test", "http://booking.test", "application/json", (r: NextRequest) => handleScorePost(r, null as never, env)],
  ["pixel-consent", hostOf(slug), originOf(slug), "application/x-www-form-urlencoded", (r: NextRequest) => handlePixelConsentPost(r, { db: hostDb([slug]) as never })],
] as const)("%s stops an endless body without a length", async (_name, host, origin, type, post) => {
  const { given, request } = endless(host, origin, type);
  expect((await post(request)).status).toBe(413);
  expect(given.stopped).toBe(true);
  expect(given.parts).toBeLessThan(10);
});
it("a body within the limit reads like the request itself", async () => {
  const f = new FormData();
  f.set("nama", "Sari \u00e9");
  const post = (body: BodyInit) => new Request("http://booking.test/x", { method: "POST", body });
  expect((await (await limitedBody(post(f), 1024))!.formData()).get("nama")).toBe("Sari \u00e9");
  expect(await (await limitedBody(post("tepat"), 5))!.text()).toBe("tepat");
  expect(await limitedBody(post("lebih!"), 5)).toBeNull();
  expect(await (await limitedBody(new Request("http://booking.test/x", { method: "POST" }), 5))!.text()).toBe("");
});
it("a sender that goes away half way leaves an empty body, not half a form and no failure", async () => {
  let sent = false;
  const body = new ReadableStream<Uint8Array>({ pull: (c) => { if (sent) c.error(new Error("aborted")); else { sent = true; c.enqueue(new TextEncoder().encode("nama=Sari&setuju=")); } } });
  const request = () => new NextRequest("http://booking.test/x", { method: "POST", body, duplex: "half", headers: { host: "booking.test", origin: "http://booking.test", "content-type": "application/json" } });
  const r = await handleScorePost(request(), null as never, env);
  expect(r.status).toBeLessThan(500);
  expect(r.status).toBeGreaterThanOrEqual(200);
  sent = false;
  const again = new Request("http://booking.test/x", { method: "POST", duplex: "half", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new ReadableStream<Uint8Array>({ pull: (c) => { if (sent) c.error(new Error("aborted")); else { sent = true; c.enqueue(new TextEncoder().encode("nama=Sari")); } } }) } as RequestInit);
  expect(await (await limitedBody(again, 1024))!.text()).toBe("");
});
