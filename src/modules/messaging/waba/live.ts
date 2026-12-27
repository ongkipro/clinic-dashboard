// Meta itself behind the WABA port (DEC-374): the clinic goes through Meta's own hosted Embedded Signup page, so no script of Meta runs on ours. The KlinikMu
// team then names the clinic's business portfolio, and everything else is asked from Meta with our system user: the clinic's token, the WABA it opened to
// us, its state. Read in Meta's documentation on 27 December 2026 (embedded-signup/hosted-es, solution-providers/manage-accounts, local-storage,
// business-phone-numbers/registration) and never tried against Meta: tests answer from recorded shapes (tests/messaging/waba-live.test.ts).
// Errors carry the operation and the status only: never a token, a PIN or a body of Meta.
import { createHmac } from "node:crypto";
import { CloudApiError, GRAPH_ORIGIN, graphCaller, graphFetch } from "../cloud/cloud";
import { whatsappConfig, type WhatsappConfig } from "../cloud/config";
import { type DisplayNameStatus, GraphRefusal, type QualityRating, type VerificationStatus, type WabaGraphPort } from "./port";

const ID = /^\d{5,32}$/;
const TOKEN = /^[\x21-\x7e]{20,2048}$/;
const NEEDED = ["whatsapp_business_management", "whatsapp_business_messaging"];
// Meta's words for the state of a name, a quality, a verification and a limit; an unknown word is read as the careful one.
const NAME: Record<string, DisplayNameStatus> = { APPROVED: "approved", AVAILABLE_WITHOUT_REVIEW: "approved", PENDING_REVIEW: "pending_review", DECLINED: "declined", EXPIRED: "declined" };
const QUALITY: Record<string, QualityRating> = { GREEN: "green", YELLOW: "yellow", RED: "red" };
const verification = (v: unknown): VerificationStatus => (v === "verified" ? "verified" : typeof v === "string" && v.startsWith("pending") ? "pending" : "unverified");
const LIMIT: Record<string, number> = { TIER_50: 50, TIER_250: 250, TIER_1K: 1_000, TIER_2K: 2_000, TIER_10K: 10_000, TIER_100K: 100_000, TIER_UNLIMITED: 100_000_000 };

type Phone = { id?: unknown; display_phone_number?: unknown; verified_name?: unknown; name_status?: unknown; quality_rating?: unknown; platform_type?: unknown; status?: unknown; whatsapp_business_manager_messaging_limit?: unknown };
const word = (v: unknown) => (typeof v === "string" ? v : "");
const nameOf = (p: Phone) => NAME[word(p.name_status)] ?? "none";
const qualityOf = (p: Phone) => QUALITY[word(p.quality_rating)] ?? "unknown";
const connected = (p: Phone) => p.platform_type === "CLOUD_API" && p.status === "CONNECTED";

export function createLiveWabaPort(cfg: Pick<WhatsappConfig, "graphVersion" | "appSecret" | "otpAccessToken">, injected?: typeof fetch): WabaGraphPort {
  const call = graphCaller(graphFetch(injected));
  const id = (op: string, v: unknown) => {
    if (typeof v !== "string" || !ID.test(v)) throw new CloudApiError(op, null);
    return v;
  };
  const url = (path: string, query: Record<string, string> = {}) => `${GRAPH_ORIGIN}/${cfg.graphVersion}/${path}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ""}`;
  const get = (op: string, token: string, path: string, query?: Record<string, string>) => call(op, url(path, query), { method: "GET", headers: { authorization: `Bearer ${token}` } });
  const post = async (op: string, token: string, path: string, body?: object) => {
    const out = (await call(op, url(path), { method: "POST", headers: { authorization: `Bearer ${token}`, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) })) as { success?: unknown } | null;
    if (out?.success !== true) throw new CloudApiError(op, 200);
  };
  const phones = async (waba: string, token: string) => {
    // a clinic has at most 20 numbers with us (W-07); Meta gives 25 a page unless asked for more
    const out = (await get("numbers", token, `${id("waba_id", waba)}/phone_numbers`, {
      fields: "id,display_phone_number,verified_name,name_status,quality_rating,platform_type,status,whatsapp_business_manager_messaging_limit", limit: "100" })) as { data?: Phone[] } | null;
    if (!Array.isArray(out?.data)) throw new CloudApiError("numbers", 200);
    return out.data;
  };
  const account = async (waba: string, token: string) =>
    (await get("account", token, id("waba_id", waba), { fields: "business_verification_status,owner_business_info" })) as { business_verification_status?: unknown; owner_business_info?: { id?: unknown } } | null;
  // the limit belongs to the portfolio, so every number says the same; before the first number Meta's lowest one counts
  const limitOf = (ps: Phone[]) => Math.max(0, ...ps.map((p) => LIMIT[word(p.whatsapp_business_manager_messaging_limit)] ?? 0)) || 250;

  /** The number under this id in the clinic's account, and it is the telephone number we were told; else it is not theirs. */
  const ofAccount = async (i: { metaWabaId: string; phoneNumberId: string; phoneNumber: string; accessToken: string }) => {
    const p = (await phones(i.metaWabaId, i.accessToken)).find((x) => x.id === i.phoneNumberId);
    const theirs = word(p?.display_phone_number).replace(/\D/g, "");
    if (!p || !theirs || theirs !== i.phoneNumber.replace(/\D/g, "")) throw new GraphRefusal("waba_number_unknown");
    return p;
  };

  return {
    // `code`: the id of the clinic's business portfolio at Meta (hosted signup answers with no code of its own)
    async exchangeCode({ code, onboardingChannel }) {
      if (onboardingChannel !== "cloud_api") throw new CloudApiError("channel", null);
      const business = id("business_id", code);
      const proof = createHmac("sha256", cfg.appSecret).update(cfg.otpAccessToken).digest("hex");
      const got = (await call("business_token", url(`${business}/system_user_access_tokens`), { method: "POST",
        headers: { authorization: `Bearer ${cfg.otpAccessToken}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ appsecret_proof: proof, fetch_only: "true" }).toString() })) as { access_token?: unknown } | null;
      const accessToken = got?.access_token;
      if (typeof accessToken !== "string" || !TOKEN.test(accessToken)) throw new CloudApiError("business_token", 200);
      // what the clinic opened to us: the newest WABA stands first; both rights are needed on the same one
      const about = ((await get("token_rights", cfg.otpAccessToken, "debug_token", { input_token: accessToken })) as { data?: { is_valid?: unknown; granular_scopes?: { scope?: unknown; target_ids?: unknown }[] } } | null)?.data;
      const targets = (scope: string) => { const t = about?.granular_scopes?.find((x) => x.scope === scope)?.target_ids; return Array.isArray(t) ? t.filter((x): x is string => typeof x === "string" && ID.test(x)) : []; };
      const [manage, send] = NEEDED.map(targets);
      const metaWabaId = manage.find((x) => send.includes(x));
      if (about?.is_valid !== true || !metaWabaId) throw new GraphRefusal("waba_permission");
      const a = await account(metaWabaId, accessToken);
      if (a?.owner_business_info?.id !== business) throw new GraphRefusal("waba_permission");
      return { accessToken, tokenKind: "business_integration_system_user", grantedScopes: NEEDED, metaWabaId, metaBusinessId: business,
        businessVerificationStatus: verification(a.business_verification_status), portfolioMessagingLimit: limitOf(await phones(metaWabaId, accessToken)) };
    },
    async subscribeApp({ metaWabaId, accessToken }) {
      await post("subscribe", accessToken, `${id("waba_id", metaWabaId)}/subscribed_apps`);
      return { subscribed: true };
    },
    async checkNumber(i) {
      // hosted signup opens numbers for the Cloud API only; one that stays in the WhatsApp Business app cannot be kept in Indonesia by us either
      if (i.isCoexistence) throw new GraphRefusal("waba_app_number");
      await ofAccount(i);
    },
    // Safe to repeat after a lost answer: a number that is connected is only read. Storage in Indonesia first, since a registered number cannot change it.
    async registerNumber(i) {
      if (i.isCoexistence) throw new GraphRefusal("waba_app_number");
      const number = id("phone_number_id", i.phoneNumberId);
      let p = await ofAccount(i); // also here: not every caller asked checkNumber first
      const again = connected(p);
      if (!again) await post("storage", i.accessToken, `${number}/settings`, { storage_configuration: { status: "IN_COUNTRY_STORAGE_ENABLED", data_localization_region: "ID" } });
      const kept = ((await get("storage_read", i.accessToken, `${number}/settings`)) as { storage_configuration?: { status?: unknown; data_localization_region?: unknown } } | null)?.storage_configuration;
      if (kept?.status !== "IN_COUNTRY_STORAGE_ENABLED" || kept.data_localization_region !== "ID") throw new GraphRefusal("waba_storage");
      if (!again) {
        await post("register", i.accessToken, `${number}/register`, { messaging_product: "whatsapp", pin: i.pin });
        p = (await ofAccount(i).catch(() => undefined)) ?? p; // it is registered; its state can be read later
      }
      return { registered: true, phoneNumberId: number, verifiedName: word(p.verified_name), displayNameStatus: nameOf(p), qualityRating: qualityOf(p) };
    },
    async fetchWabaStatus({ metaWabaId, phoneNumberIds, accessToken }) {
      const [a, ps] = await Promise.all([account(metaWabaId, accessToken), phones(metaWabaId, accessToken)]);
      return { businessVerificationStatus: verification(a?.business_verification_status), portfolioMessagingLimit: limitOf(ps),
        numbers: Object.fromEntries(ps.filter((p) => phoneNumberIds.includes(word(p.id))).map((p) => [word(p.id), { displayNameStatus: nameOf(p), qualityRating: qualityOf(p), verifiedName: word(p.verified_name) }])) };
    },
  };
}

/** Meta once WHATSAPP_* is complete, else undefined: the callers then use the mock, which refuses in production. */
export function configuredWabaPort(): WabaGraphPort | undefined {
  const cfg = whatsappConfig();
  return cfg ? createLiveWabaPort(cfg) : undefined;
}
/** Told to the database with the deployment: in production its writers take an answer of Meta only (0653). */
export const wabaPortKind = () => (whatsappConfig() ? "live" : "mock");
