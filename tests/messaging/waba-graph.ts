// Meta's Graph as the live WABA port sees it, played in memory with the shapes of its documentation. Synthetic ids and tokens.
export const BUSINESS = "200000000000077", WABA = "100000000000077", NUMBER = "300000000000077", PHONE = "+6281300000077", ACCESS = "EAAB-sintetis-token-klinik-0000000077";
export const ENV = {
  WHATSAPP_GRAPH_VERSION: "v27.0", WHATSAPP_APP_SECRET: "0123456789abcdef0123456789abcdef", WHATSAPP_VERIFY_TOKEN: "verify-token-sintetis-01",
  WHATSAPP_OTP_PHONE_NUMBER_ID: "100000000000001", WHATSAPP_OTP_ACCESS_TOKEN: "EAAG-sintetis-bukan-token-asli-000000",
};
type Call = { method: string; path: string; token: string; body: string };
type Play = { scopes?: Record<string, string[]>; valid?: boolean; owner?: string; verification?: string; region?: string; connected?: boolean; phone?: object; fail?: Record<string, number> };

export function graph(o: Play = {}) {
  const calls: Call[] = [];
  let connected = o.connected ?? false;
  let storage: object | undefined;
  const f = (async (input: string, init: RequestInit) => {
    const u = new URL(input), body = String(init.body ?? "");
    if (u.origin !== "https://graph.facebook.com") throw new Error(`other host: ${u.origin}`);
    calls.push({ method: init.method!, path: u.pathname, token: new Headers(init.headers).get("authorization")!.replace("Bearer ", ""), body });
    const last = u.pathname.split("/").at(-1)!;
    if (o.fail?.[last]) return Response.json({ error: { message: "a body nobody may repeat" } }, { status: o.fail[last] });
    if (last === "system_user_access_tokens") return Response.json({ access_token: ACCESS });
    if (last === "debug_token") return Response.json({ data: { is_valid: o.valid ?? true, granular_scopes: Object.entries(o.scopes ?? { whatsapp_business_management: [WABA], whatsapp_business_messaging: [WABA] }).map(([scope, target_ids]) => ({ scope, target_ids })) } });
    if (last === "subscribed_apps") return Response.json({ success: true });
    if (last === "phone_numbers") return Response.json({ data: [{ id: NUMBER, display_phone_number: "+62 813-0000-0077", verified_name: "Klinik Sintetis", name_status: "PENDING_REVIEW", quality_rating: "UNKNOWN",
      whatsapp_business_manager_messaging_limit: "TIER_250", ...(connected ? { platform_type: "CLOUD_API", status: "CONNECTED" } : { platform_type: "NOT_APPLICABLE", status: "PENDING" }), ...o.phone }] });
    if (last === "settings" && init.method === "POST") { storage = { ...JSON.parse(body).storage_configuration, ...(o.region && { data_localization_region: o.region }) }; return Response.json({ success: true }); }
    if (last === "settings") return Response.json(storage ? { storage_configuration: storage } : {});
    if (last === "register") { connected = true; return Response.json({ success: true }); }
    if (last === WABA) return Response.json({ id: WABA, business_verification_status: o.verification ?? "verified", owner_business_info: { id: o.owner ?? BUSINESS, name: "PT Sintetis" } });
    throw new Error(`not played: ${init.method} ${u.pathname}`);
  }) as unknown as typeof fetch;
  return { f, calls };
}
