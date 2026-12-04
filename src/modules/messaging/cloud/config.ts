// Meta WhatsApp Cloud API configuration (HYG-AUDIT-31 preparation, wave 18; RELEASE gate 3; deploy/whatsapp.md). Environment only, never
// code. All five variables or none (like OBJECT_STORE_*): none keeps the mock adapters (DEC-082: no live Meta call), a partial or malformed
// set refuses with the variable names only, never a value. Setting them is the owner's activation step: nothing in tests or local runs
// sets them, and the adapter (cloud.ts) is only reached through these values.
export const WHATSAPP_VARS = [
  "WHATSAPP_GRAPH_VERSION", // e.g. v21.0
  "WHATSAPP_APP_SECRET", // the Meta app secret: signs webhooks (X-Hub-Signature-256)
  "WHATSAPP_VERIFY_TOKEN", // chosen by the owner; Meta echoes it on the webhook subscribe handshake
  "WHATSAPP_OTP_PHONE_NUMBER_ID", // the platform sender of the `kode_otp` authentication template
  "WHATSAPP_OTP_ACCESS_TOKEN", // a system-user token with whatsapp_business_messaging on that number
] as const;

export type WhatsappConfig = {
  graphVersion: string;
  appSecret: Buffer;
  verifyToken: string;
  otpPhoneNumberId: string;
  otpAccessToken: string;
};

export class WhatsappConfigError extends Error {
  override name = "WhatsappConfigError";
}

export function parseWhatsappConfig(env: Record<string, string | undefined>): WhatsappConfig | null {
  const v = (n: (typeof WHATSAPP_VARS)[number]) => (env[n] ?? "").trim();
  const set = WHATSAPP_VARS.filter((n) => v(n) !== "");
  if (set.length === 0) return null;
  const bad: string[] = WHATSAPP_VARS.filter((n) => !set.includes(n));
  if (set.includes("WHATSAPP_GRAPH_VERSION") && !/^v\d{1,3}\.\d{1,2}$/.test(v("WHATSAPP_GRAPH_VERSION"))) bad.push("WHATSAPP_GRAPH_VERSION (vNN.N)");
  if (set.includes("WHATSAPP_APP_SECRET") && !/^[0-9a-f]{32,128}$/i.test(v("WHATSAPP_APP_SECRET"))) bad.push("WHATSAPP_APP_SECRET");
  if (set.includes("WHATSAPP_VERIFY_TOKEN") && !/^[0-9A-Za-z_-]{16,128}$/.test(v("WHATSAPP_VERIFY_TOKEN"))) bad.push("WHATSAPP_VERIFY_TOKEN (16–128 of A-Z a-z 0-9 _ -)");
  if (set.includes("WHATSAPP_OTP_PHONE_NUMBER_ID") && !/^\d{5,32}$/.test(v("WHATSAPP_OTP_PHONE_NUMBER_ID"))) bad.push("WHATSAPP_OTP_PHONE_NUMBER_ID");
  if (set.includes("WHATSAPP_OTP_ACCESS_TOKEN") && !/^[0-9A-Za-z_-]{20,1024}$/.test(v("WHATSAPP_OTP_ACCESS_TOKEN"))) bad.push("WHATSAPP_OTP_ACCESS_TOKEN");
  if (bad.length) throw new WhatsappConfigError(`WhatsApp configuration is incomplete or invalid; set all or none of ${WHATSAPP_VARS.join(", ")}. Problem: ${bad.join(", ")}`);
  return {
    graphVersion: v("WHATSAPP_GRAPH_VERSION"),
    // Meta signs with the app secret string as the HMAC key (its UTF-8 bytes), not the hex-decoded value.
    appSecret: Buffer.from(v("WHATSAPP_APP_SECRET"), "utf8"),
    verifyToken: v("WHATSAPP_VERIFY_TOKEN"),
    otpPhoneNumberId: v("WHATSAPP_OTP_PHONE_NUMBER_ID"),
    otpAccessToken: v("WHATSAPP_OTP_ACCESS_TOKEN"),
  };
}

let cached: WhatsappConfig | null | undefined;
// The process-wide configuration, read once.
export function whatsappConfig(): WhatsappConfig | null {
  if (cached === undefined) cached = parseWhatsappConfig(process.env);
  return cached;
}
// Tests only.
export function setWhatsappConfigForTests(c: WhatsappConfig | null | undefined): void {
  cached = c;
}
