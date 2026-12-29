// Whose session a sign-in step belongs to (enrolment, lock screen): the account email, read on
// the server through the surface's existing `ownSecurity` (the read /saya/keamanan and
// /vendor/keamanan already use; it reads the session without the gate, so a locked or
// not-yet-enrolled session is shown too). No auth configuration: nothing is
// shown; the step itself works without the cue. A form below it waits for it: inside a
// <Suspense> of its own it would come late and push the form down.
import { CircleUser } from "lucide-react";
import { headers } from "next/headers";
import s from "./auth.module.css";

type OwnSecurityReader = { ownSecurity(h: Headers): Promise<{ email: string } | null> };

export async function AccountCue({ auth }: { auth: () => Promise<OwnSecurityReader> }) {
  const h = await headers();
  let email: string | null = null;
  try {
    email = (await (await auth()).ownSecurity(h))?.email ?? null;
  } catch {
    email = null; // optional cue; the form's own API call reports real failures
  }
  if (!email) return null;
  return (
    <p className={s.account}>
      <CircleUser aria-hidden="true" />
      <span>
        Masuk sebagai <strong>{email}</strong>
      </span>
    </p>
  );
}
