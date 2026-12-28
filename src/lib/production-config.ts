// What a server with DEPLOY_ENV=production may not start without, or with (src/instrumentation.ts; deploy/production/compose.yaml). Each part of the app
// already refuses by itself, but only when it is first used: a missing secret would be found by the first patient who books. Coolify fills most of these by
// itself, and compose hands a value nobody set on as empty text. Names only: a value never goes into a message.
type Env = Partial<Record<string, string | undefined>>;

export const PRODUCTION_SECRETS = ["BETTER_AUTH_SECRET", "AFTERCARE_OTP_SECRET", "IMPORT_HMAC_SECRET", "PIXEL_CONSENT_SECRET", "PUBLIC_BOOKING_HMAC_SECRET"] as const;
const DATABASES = ["APP_DATABASE_URL", "AUTH_DATABASE_URL", "VENDOR_DATABASE_URL"] as const; // three logins with different rights
const REQUIRED = [...DATABASES, "KEK_FILE", "TRUSTED_IP_HEADER"] as const;
// The fallbacks of local runs in our own source, and what people write in an example.
const NOT_SECRET = /synthetic|non-?prod|clinic-?dashboard|change-?me|replace-|example|01234567|abcdefgh/i;
const LOCAL = /^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::1?\])$/;

export function productionConfigErrors(env: Env = process.env): string[] {
  if (env.DEPLOY_ENV !== "production") return [];
  const value = (k: string) => env[k]?.trim() ?? "";
  const out: string[] = REQUIRED.filter((k) => !value(k)).map((k) => `${k} is missing`);
  const seen = new Map<string, string>();
  // SITE_PROBE_SECRET is needed only with own addresses of clinics (siteDomains asks for it); when it is set, it is a secret like the others.
  for (const k of [...PRODUCTION_SECRETS, ...(value("SITE_PROBE_SECRET") ? ["SITE_PROBE_SECRET"] : [])]) {
    const v = value(k);
    if (v.length < 32) out.push(`${k} is missing or shorter than 32 characters`);
    else if (NOT_SECRET.test(v) || new Set(v).size < 10) out.push(`${k} is a demo or guessable value`);
    else if (seen.has(v)) out.push(`${k} is the same as ${seen.get(v)}`);
    else seen.set(v, k);
  }
  const origin = (k: string) => { const u = URL.canParse(value(k)) ? new URL(value(k)) : null; return u?.protocol === "https:" && !LOCAL.test(u.hostname) ? u.origin : null; };
  for (const k of ["APP_URL", "VENDOR_URL"]) if (!origin(k)) out.push(`${k} must be a public https address`);
  if (origin("APP_URL") && origin("APP_URL") === origin("VENDOR_URL")) out.push("VENDOR_URL is the same as APP_URL");
  const login = (k: string) => { const u = URL.canParse(value(k)) ? new URL(value(k)) : null; return u && /^postgres(ql)?:$/.test(u.protocol) ? u.username : ""; };
  DATABASES.forEach((k, i) => {
    if (value(k) && !login(k)) out.push(`${k} must be a postgres address with its login`);
    const twin = DATABASES.slice(0, i).find((o) => login(k) && login(o) === login(k));
    if (twin) out.push(`${k} has the same login as ${twin}`);
  });
  if (value("ALLOW_INSECURE_APP_URL")) out.push("ALLOW_INSECURE_APP_URL is for local runs only");
  // Cloudflare's published test keys: they pass (or fail) everybody.
  for (const k of Object.keys(env).filter((x) => /^TURNSTILE_(SITE|SECRET)_KEY(_\d+)?$/.test(x))) if (/^[123]x0{10}/i.test(value(k))) out.push(`${k} is a test key`);
  return out;
}

export function checkProductionConfig(env: Env = process.env): void {
  const errors = productionConfigErrors(env);
  if (errors.length) throw new Error(`production configuration refused: ${errors.join("; ")}`);
}
