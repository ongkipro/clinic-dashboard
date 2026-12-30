// HYG-AUDIT-31 preparation (wave 18): the Meta WhatsApp Cloud API adapter against recorded request/response shapes only. `fetch` is an
// injected recorder; the global fetch is stubbed to fail the test if anything reaches the network. Synthetic numbers and tokens.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSendRequest, CloudApiError, createCloudInboxPort, createCloudOtpPort, GRAPH_ORIGIN } from "../../src/modules/messaging/cloud/cloud";
import { codeMessage, sendFailureOf } from "../../src/modules/messaging/inbox/port";
import { parseWhatsappConfig, WHATSAPP_VARS } from "../../src/modules/messaging/cloud/config";
import { configuredPublicBookingOtpPort } from "../../src/modules/public-site/booking/db";

const ENV = {
  WHATSAPP_GRAPH_VERSION: "v21.0",
  WHATSAPP_APP_SECRET: "0123456789abcdef0123456789abcdef",
  WHATSAPP_VERIFY_TOKEN: "verify-token-sintetis-01",
  WHATSAPP_OTP_PHONE_NUMBER_ID: "100000000000001",
  WHATSAPP_OTP_ACCESS_TOKEN: "EAAG-sintetis-bukan-token-asli-000000",
};
const cfg = parseWhatsappConfig(ENV)!;
// Recorded Graph answers (shapes from the Cloud API reference; ids synthetic).
const SENT = { messaging_product: "whatsapp", contacts: [{ input: "6281200000001", wa_id: "6281200000001" }], messages: [{ id: "wamid.HBgNNjI4MTIwMDAwMDAwMRUCABEYEjAwMDAwMDAwMDAwMDAwMDAwMAA=" }] };
const TEMPLATES = { data: [
  { name: "kode_otp", language: "id", category: "AUTHENTICATION", status: "APPROVED", id: "1", components: [{ type: "BODY", text: "*{{1}}* adalah kode verifikasi Anda." }, { type: "BUTTONS" }] },
  { name: "pengingat_janji", language: "id", category: "UTILITY", status: "PENDING", id: "2", components: [{ type: "BODY", text: "Halo {{1}}, mengingatkan janji Anda di {{2}}." }] },
  { name: "lama", language: "id", category: "UTILITY", status: "PAUSED", id: "3", components: [] },
  { name: "aneh", language: "id", category: "OTHER", status: "APPROVED", id: "4", components: [] },
] };
const recorder = (answers: { status: number; body: unknown }[]) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const a = answers.shift()!;
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { f, calls };
};

beforeEach(() => vi.stubGlobal("fetch", () => { throw new Error("network call in a test"); }));
afterEach(() => vi.unstubAllGlobals());

describe("configuration: all or none", () => {
  it("none = mock, all = config, partial or malformed = refusal naming variables only", () => {
    expect(parseWhatsappConfig({})).toBeNull();
    expect(cfg).toMatchObject({ graphVersion: "v21.0", otpPhoneNumberId: "100000000000001" });
    const partial = (() => { try { parseWhatsappConfig({ ...ENV, WHATSAPP_OTP_ACCESS_TOKEN: "" }); return "ok"; } catch (e) { return (e as Error).message; } })();
    expect(partial).toContain("WHATSAPP_OTP_ACCESS_TOKEN");
    const bad = (() => { try { parseWhatsappConfig({ ...ENV, WHATSAPP_GRAPH_VERSION: "latest" }); return "ok"; } catch (e) { return (e as Error).message; } })();
    expect(bad).toContain("WHATSAPP_GRAPH_VERSION");
    for (const v of Object.values(ENV)) { expect(partial).not.toContain(v); expect(bad).not.toContain(v); }
    expect(WHATSAPP_VARS).toHaveLength(5);
  });
  it("the booking OTP port is the mock without WHATSAPP_*, the Cloud sender with it", () => {
    expect(configuredPublicBookingOtpPort({ DEPLOY_ENV: "production" }).isAvailable!({ DEPLOY_ENV: "production" })).toBe(false);
    expect(configuredPublicBookingOtpPort({ ...ENV, DEPLOY_ENV: "production" }).isAvailable!({ DEPLOY_ENV: "production" })).toBe(true);
  });
  it("structural guard: under vitest the Cloud sender without a recorded fetch refuses before any request", async () => {
    const port = configuredPublicBookingOtpPort({ ...ENV });
    const e = await port.sendOtp({ slug: "x", phoneE164: "+6281200000001", otpCode: "123456", templateName: "kode_otp" }).catch((x) => x);
    expect(e).toBeInstanceOf(CloudApiError);
    expect(e.op).toBe("live_fetch_in_test");
  });
});

describe("request building (recorded shapes)", () => {
  it("kode_otp: authentication template, the code in the body and the copy-code button, language id", async () => {
    const { f, calls } = recorder([{ status: 200, body: SENT }]);
    await createCloudOtpPort(cfg, f).sendOtp({ slug: "klinik-sintetis", phoneE164: "+6281200000001", otpCode: "482913", templateName: "kode_otp" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${GRAPH_ORIGIN}/v21.0/100000000000001/messages`);
    expect(calls[0].init.method).toBe("POST");
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe(`Bearer ${ENV.WHATSAPP_OTP_ACCESS_TOKEN}`);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      messaging_product: "whatsapp", recipient_type: "individual", to: "6281200000001", type: "template",
      template: { name: "kode_otp", language: { code: "id" }, components: [
        { type: "body", parameters: [{ type: "text", text: "482913" }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "482913" }] },
      ] },
    });
  });
  it("codeMessage produces the exact authentication request body (body + copy-code button)", () => {
    const r = buildSendRequest("v21.0", codeMessage({
      metaWabaId: "200000000000002", phoneNumberId: "100000000000001", to: "+6281200000001",
      templateName: "kode_otp", language: "id", code: "482913", accessToken: ENV.WHATSAPP_OTP_ACCESS_TOKEN,
    }));
    expect(JSON.parse(String(r.init.body))).toEqual({
      messaging_product: "whatsapp", recipient_type: "individual", to: "6281200000001", type: "template",
      template: { name: "kode_otp", language: { code: "id" }, components: [
        { type: "body", parameters: [{ type: "text", text: "482913" }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "482913" }] },
      ] },
    });
  });
  it("utility template params are the definer's params only (ids-only outbox; no clinical text added); free text has no preview", () => {
    const t = buildSendRequest("v21.0", { kind: "template", metaWabaId: "200000000000002", phoneNumberId: "100000000000001", to: "6281200000002",
      templateName: "perawatan_anda", language: "id", params: ["Rina", "Klinik Sintetis – Cabang Utama", "/aftercare/tok"], accessToken: "EAAG-x" });
    expect(JSON.parse(String(t.init.body)).template.components).toEqual([{ type: "body", parameters: [
      { type: "text", text: "Rina" }, { type: "text", text: "Klinik Sintetis – Cabang Utama" }, { type: "text", text: "/aftercare/tok" }] }]);
    const x = buildSendRequest("v21.0", { kind: "text", metaWabaId: "", phoneNumberId: "100000000000001", to: "+62 812-0000-0003", body: "Halo", accessToken: "EAAG-x" });
    expect(JSON.parse(String(x.init.body))).toMatchObject({ to: "6281200000003", type: "text", text: { preview_url: false, body: "Halo" } });
    expect(() => buildSendRequest("v21.0", { kind: "text", metaWabaId: "", phoneNumberId: "../evil", to: "6281200000003", body: "x", accessToken: "t" })).toThrow(CloudApiError);
    expect(() => buildSendRequest("v21.0", { kind: "text", metaWabaId: "", phoneNumberId: "100000000000001", to: "0812", body: "x", accessToken: "t" })).toThrow(CloudApiError);
  });
});

describe("responses (recorded)", () => {
  it("a send returns Meta's wamid; an error names the HTTP status only (never the token or the body)", async () => {
    const ok = recorder([{ status: 200, body: SENT }]);
    const port = createCloudInboxPort(cfg, ok.f);
    const send = { kind: "text" as const, metaWabaId: "", phoneNumberId: "100000000000001", to: "6281200000001", body: "Halo", accessToken: "EAAG-rahasia-sintetis" };
    expect(await port.sendMessage(send)).toEqual({ providerMessageId: SENT.messages[0].id });
    const err = recorder([{ status: 401, body: { error: { message: "Invalid OAuth access token EAAG-rahasia-sintetis", code: 190 } } }]);
    const e = await createCloudInboxPort(cfg, err.f).sendMessage(send).catch((x) => x);
    expect(e).toBeInstanceOf(CloudApiError);
    expect(e.message).toBe("whatsapp send failed (HTTP 401)");
    const odd = recorder([{ status: 200, body: { messages: [{ id: "not-a-wamid" }] } }]);
    expect(await createCloudInboxPort(cfg, odd.f).sendMessage(send).catch((x) => x.message)).toBe("whatsapp send_response failed (HTTP 200)");
  });
  it("an error says whether the message may have left: refused by Meta, surely not sent, or unknown (HYG-AUDIT-118)", async () => {
    const send = { kind: "text" as const, metaWabaId: "", phoneNumberId: "100000000000001", to: "6281200000001", body: "Halo", accessToken: "EAAG-rahasia-sintetis" };
    const outcome = async (f: unknown) => sendFailureOf(await createCloudInboxPort(cfg, f as typeof fetch).sendMessage(send).then(() => "sent", (x) => x));
    const status = (n: number, body = "{}") => async () => new Response(body, { status: n });
    const network = (code: string) => async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code } }); };
    for (const n of [400, 401, 403, 404]) expect(await outcome(status(n)), String(n)).toBe("refused");
    expect(await outcome(status(429))).toBe("not_sent");
    for (const c of ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]) expect(await outcome(network(c)), c).toBe("not_sent");
    for (const c of ["ECONNRESET", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT"]) expect(await outcome(network(c)), c).toBe("unknown");
    // no address could be reached: a connect error, or one per address (Node tries IPv6 and IPv4)
    const at = (code: string, syscall: string) => Object.assign(new Error(code), { code, syscall });
    const cause = (c: unknown) => async () => { throw Object.assign(new TypeError("fetch failed"), { cause: c }); };
    expect(await outcome(cause(at("ENETUNREACH", "connect")))).toBe("not_sent");
    expect(await outcome(cause(new AggregateError([at("ENETUNREACH", "connect"), at("ECONNREFUSED", "connect")])))).toBe("not_sent");
    expect(await outcome(cause(at("EHOSTUNREACH", "read")))).toBe("unknown");
    expect(await outcome(cause(new AggregateError([at("ECONNREFUSED", "connect"), at("ECONNRESET", "read")])))).toBe("unknown");
    for (const n of [408, 500, 503]) expect(await outcome(status(n)), String(n)).toBe("unknown");
    // the status decides, also when the body cannot be cancelled
    const stuck = (n: number) => async () => new Response(new ReadableStream({ cancel() { throw new DOMException("timeout", "TimeoutError"); } }), { status: n });
    expect([await outcome(stuck(502)), await outcome(stuck(429)), await outcome(stuck(400))]).toEqual(["unknown", "not_sent", "refused"]);
    expect(await outcome(status(200, "null"))).toBe("unknown");
    expect(await outcome(status(200, "<html>"))).toBe("unknown");
    expect(await outcome(status(200, JSON.stringify({ messages: [{ id: "not-a-wamid" }] })))).toBe("unknown");
    expect(await outcome(async () => { throw new DOMException("timeout", "TimeoutError"); })).toBe("unknown");
  });

  it("templates map to the port's shape; paused or unknown categories are not sendable", async () => {
    const { f, calls } = recorder([{ status: 200, body: TEMPLATES }]);
    const list = await createCloudInboxPort(cfg, f).fetchTemplates({ metaWabaId: "200000000000002", accessToken: "EAAG-x" });
    expect(calls[0].url).toBe(`${GRAPH_ORIGIN}/v21.0/200000000000002/message_templates?fields=name,language,category,status,components&limit=100`);
    expect(list).toEqual([
      { name: "kode_otp", language: "id", category: "authentication", status: "approved", body: "*{{1}}* adalah kode verifikasi Anda.", paramCount: 1 },
      { name: "pengingat_janji", language: "id", category: "utility", status: "pending", body: "Halo {{1}}, mengingatkan janji Anda di {{2}}.", paramCount: 2 },
      { name: "lama", language: "id", category: "utility", status: "rejected", body: "", paramCount: 0 },
    ]);
  });
});
