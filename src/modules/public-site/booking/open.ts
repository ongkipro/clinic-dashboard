// Can a patient of this clinic finish an online booking now? The same tests as the code route (api/v1/public/booking/otp), asked before anything is
// typed, so a page never leads into a form that cannot end. It only chooses what a page says: the route keeps every check of its own.
import { envOf } from "../../platform/residency";
import { resolveHostName, turnstileKeys } from "../hosts";
import { configuredPublicBookingOtpPort } from "./db";

type Env = Partial<Record<string, string>>;

/** The answer for an address whose Turnstile widget has this slot. */
export function codeRouteOpen(slot: number, env: Env = process.env): boolean {
  const production = envOf(env.DEPLOY_ENV) === "production";
  if (production && !env.TRUSTED_IP_HEADER?.trim()) return false; // publicClientIp refuses
  const { siteKey, secret } = turnstileKeys(slot, env);
  // verifyTurnstile: without a secret it passes only outside production; with one it needs a token, which only a widget with its site key gives.
  if (secret ? !siteKey : production) return false;
  try {
    const port = configuredPublicBookingOtpPort(env);
    return port.isAvailable?.(env) ?? true;
  } catch {
    return false; // half a WHATSAPP_* set: the route answers "tidak_tersedia"
  }
}

/** Whether online booking works for this clinic: the widget is that of its main address (0425). A clinic without an address yet (a preview) counts as slot 1. */
export async function onlineBookingOpen(slug: string, db: Parameters<typeof resolveHostName>[1], env: Env = process.env): Promise<boolean> {
  const clinic = await resolveHostName({ kind: "sub", name: slug }, db);
  const main = clinic ? (clinic.isMain ? clinic : await resolveHostName(clinic.main, db)) : null;
  return codeRouteOpen(main?.slot ?? 1, env);
}
