// The proof of a signature in the room: a current code of the authenticator, or none within 5 minutes of the last check, as the doctor signs.
import "server-only";
import { headers } from "next/headers";
import { getAuth } from "../../../auth/instance";
import type { StepUp } from "../../../auth/server";

/** Whether the reader's account can sign at all; unread counts as yes, the server still asks for the code. */
export async function hasAuthenticator(): Promise<boolean> {
  return (await getAuth()).ownSecurity(await headers()).then((o) => o?.totpEnabled ?? true, () => true);
}

export async function roomProof(code: string, fresh: boolean): Promise<StepUp | null> {
  if (code && !/^\d{6}$/.test(code)) return null;
  const [h, auth] = [await headers(), await getAuth()];
  if (code) return auth.stepUp(h, code);
  return fresh ? auth.freshStepUp(h, 5 * 60_000) : null;
}
