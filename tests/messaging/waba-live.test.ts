// The live WABA port (DEC-374) against a Graph played here: requests and answers have the shapes of Meta's documentation (27 December 2026), ids and tokens
// are synthetic, and nothing reaches the network. It proves what we ask and how we read the answer, not that Meta answers so.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseWhatsappConfig, setWhatsappConfigForTests } from "../../src/modules/messaging/cloud/config";
import { configuredWabaPort, createLiveWabaPort, wabaPortKind } from "../../src/modules/messaging/waba/live";
import { GraphRefusal } from "../../src/modules/messaging/waba/port";
import { ACCESS, BUSINESS, ENV, graph, NUMBER, PHONE, WABA } from "./waba-graph";

const cfg = parseWhatsappConfig(ENV)!;
const why = (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof GraphRefusal ? e.reason : (e as Error).message));
const number = { metaWabaId: WABA, phoneNumberId: NUMBER, phoneNumber: PHONE, accessToken: ACCESS, isCoexistence: false };
const register = { ...number, displayName: "Klinik Sintetis", pin: "123456", historySyncEnabled: false };

beforeEach(() => vi.stubGlobal("fetch", () => { throw new Error("network call in a test"); }));
afterEach(() => { vi.unstubAllGlobals(); setWhatsappConfigForTests(undefined); });

describe("connecting a clinic", () => {
  it("asks for the clinic's token with our system user and its proof, and takes the WABA from Meta's answer, never from us", async () => {
    const g = graph();
    const r = await createLiveWabaPort(cfg, g.f).exchangeCode({ code: BUSINESS, onboardingChannel: "cloud_api" });
    expect(r).toEqual({ accessToken: ACCESS, tokenKind: "business_integration_system_user", grantedScopes: ["whatsapp_business_management", "whatsapp_business_messaging"], metaWabaId: WABA, metaBusinessId: BUSINESS,
      businessVerificationStatus: "verified", portfolioMessagingLimit: 250 });
    const [first] = g.calls;
    expect(first.path).toBe(`/v27.0/${BUSINESS}/system_user_access_tokens`);
    expect(first.token).toBe(ENV.WHATSAPP_OTP_ACCESS_TOKEN);
    expect(new URLSearchParams(first.body)).toEqual(new URLSearchParams({ appsecret_proof: createHmac("sha256", ENV.WHATSAPP_APP_SECRET).update(ENV.WHATSAPP_OTP_ACCESS_TOKEN).digest("hex"), fetch_only: "true" }));
    expect(g.calls.slice(2).every((c) => c.token === ACCESS)).toBe(true); // the clinic's own data with the clinic's own token
  });
  it("refuses a missing right, a token that is no longer valid, and a WABA of another business", async () => {
    const run = (o: Parameters<typeof graph>[0]) => why(createLiveWabaPort(cfg, graph(o).f).exchangeCode({ code: BUSINESS, onboardingChannel: "cloud_api" }));
    expect(await run({ scopes: { whatsapp_business_management: [WABA] } })).toBe("waba_permission");
    expect(await run({ scopes: { whatsapp_business_management: [WABA], whatsapp_business_messaging: ["100000000000099"] } })).toBe("waba_permission");
    expect(await run({ valid: false })).toBe("waba_permission");
    expect(await run({ owner: "200000000000099" })).toBe("waba_permission");
    // an id that is none never becomes part of an address
    for (const code of ["", "12", "me/accounts", "1234567?x=1", "code-verified"]) { const g = graph(); expect(await why(createLiveWabaPort(cfg, g.f).exchangeCode({ code, onboardingChannel: "cloud_api" }))).toMatch(/business_id failed/); expect(g.calls).toEqual([]); }
  });
  it("an error of Meta names the step and the status only", async () => {
    const m = await why(createLiveWabaPort(cfg, graph({ fail: { system_user_access_tokens: 400 } }).f).exchangeCode({ code: BUSINESS, onboardingChannel: "cloud_api" }));
    expect(m).toBe("whatsapp business_token failed (HTTP 400)");
    expect(m).not.toContain(ENV.WHATSAPP_OTP_ACCESS_TOKEN);
  });
  it("subscribes our app to the clinic's WABA", async () => {
    const g = graph();
    expect(await createLiveWabaPort(cfg, g.f).subscribeApp({ metaWabaId: WABA, accessToken: ACCESS })).toEqual({ subscribed: true });
    expect(g.calls).toMatchObject([{ method: "POST", path: `/v27.0/${WABA}/subscribed_apps`, token: ACCESS }]);
  });
});

describe("a number", () => {
  it("must stand in the WABA under its id, and not stay in the WhatsApp Business app", async () => {
    const port = createLiveWabaPort(cfg, graph().f);
    expect(await why(port.checkNumber(number))).toBe("ok");
    expect(await why(port.checkNumber({ ...number, phoneNumber: "+6281300000999" }))).toBe("waba_number_unknown");
    expect(await why(port.checkNumber({ ...number, phoneNumberId: "300000000000099" }))).toBe("waba_number_unknown");
    expect(await why(port.checkNumber({ ...number, isCoexistence: true }))).toBe("waba_app_number");
  });
  it("is stored in Indonesia first and registered after that; the name goes to review", async () => {
    const g = graph();
    expect(await createLiveWabaPort(cfg, g.f).registerNumber(register)).toEqual({ registered: true, phoneNumberId: NUMBER, verifiedName: "Klinik Sintetis", displayNameStatus: "pending_review", qualityRating: "unknown" });
    expect(g.calls.filter((c) => c.method === "POST").map((c) => [c.path.split("/").at(-1), JSON.parse(c.body)])).toEqual([
      ["settings", { storage_configuration: { status: "IN_COUNTRY_STORAGE_ENABLED", data_localization_region: "ID" } }], ["register", { messaging_product: "whatsapp", pin: "123456" }]]);
  });
  it("another telephone number than the one of that id is refused before anything is set at Meta", async () => {
    const g = graph();
    expect(await why(createLiveWabaPort(cfg, g.f).registerNumber({ ...register, phoneNumber: "+6281300000999" }))).toBe("waba_number_unknown");
    expect(g.calls.every((c) => c.method !== "POST")).toBe(true);
    // an account that shows no telephone number for the id proves nothing, also when none was typed
    expect(await why(createLiveWabaPort(cfg, graph({ phone: { display_phone_number: "" } }).f).registerNumber({ ...register, phoneNumber: "+" }))).toBe("waba_number_unknown");
  });
  it("a second try after a lost answer registers nothing again", async () => {
    const g = graph();
    const port = createLiveWabaPort(cfg, g.f);
    await port.registerNumber(register);
    const posts = g.calls.filter((c) => c.method === "POST").length;
    expect((await port.registerNumber(register)).registered).toBe(true);
    expect(g.calls.filter((c) => c.method === "POST")).toHaveLength(posts);
  });
  it("is refused when its messages would be kept elsewhere, also when somebody registered it before", async () => {
    const g = graph({ region: "SG" });
    expect(await why(createLiveWabaPort(cfg, g.f).registerNumber(register))).toBe("waba_storage");
    expect(g.calls.some((c) => c.path.endsWith("/register"))).toBe(false);
    expect(await why(createLiveWabaPort(cfg, graph({ connected: true }).f).registerNumber(register))).toBe("waba_storage");
  });
  it("its state is read with the careful word for what we do not know", async () => {
    const read = async (o: Parameters<typeof graph>[0]) => createLiveWabaPort(cfg, graph(o).f).fetchWabaStatus({ metaWabaId: WABA, phoneNumberIds: [NUMBER], accessToken: ACCESS });
    expect(await read({ phone: { name_status: "APPROVED", quality_rating: "RED", whatsapp_business_manager_messaging_limit: "TIER_10K" }, verification: "pending_submission" })).toEqual({ businessVerificationStatus: "pending", portfolioMessagingLimit: 10_000,
      numbers: { [NUMBER]: { displayNameStatus: "approved", qualityRating: "red", verifiedName: "Klinik Sintetis" } } });
    expect(await read({ phone: { name_status: "BARU", quality_rating: "UNGU", whatsapp_business_manager_messaging_limit: "TIER_X" }, verification: "lain" })).toMatchObject({ businessVerificationStatus: "unverified", portfolioMessagingLimit: 250,
      numbers: { [NUMBER]: { displayNameStatus: "none", qualityRating: "unknown" } } });
  });
});

describe("which port", () => {
  it("the mock without WHATSAPP_*, Meta with it; under vitest never without a recorded fetch", () => {
    setWhatsappConfigForTests(null);
    expect([configuredWabaPort(), wabaPortKind()]).toEqual([undefined, "mock"]);
    setWhatsappConfigForTests(cfg);
    expect(wabaPortKind()).toBe("live");
    expect(() => configuredWabaPort()).toThrow(/live_fetch_in_test/);
  });
});
