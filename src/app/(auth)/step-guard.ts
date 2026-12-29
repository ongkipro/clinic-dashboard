// A sign-in step opened without what it works on is a dead end: its API refuses every answer. The page sends the person to the
// sign-in screen instead, before its form renders. This is navigation only; who may do what stays with the auth API (src/auth/server.ts).
// No loop is possible: the sign-in screens never redirect on their own.
import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInFor } from "../../lib/return-to";

type SessionReader = { checkSession(h: Headers, opts: { activity: false }): Promise<{ gate: string }> };

// Enrolment: they need a session in any state. A locked session or one still owing its second factor stays here
// ("anonymous" is the same answer every page gate uses). A failed read keeps the screen; the form's own call reports it.
// `locked`: for a step whose calls a locked session may not make (a new authenticator): the lock screen first, else a reload leads nowhere.
export async function needsSession(auth: () => Promise<SessionReader>, signIn: string, locked?: string): Promise<void> {
  const h = await headers();
  let gate: string | undefined;
  try {
    gate = (await (await auth()).checkSession(h, { activity: false })).gate;
  } catch {
    return;
  }
  if (gate === "anonymous") redirect(signIn);
  if (locked && gate === "locked") redirect(locked);
}

/** The lock screen is for a locked session only. Opened by its address, or drawn before another tab lifted the lock, it says something that is not true and asks for a
 *  password for nothing: it goes on to `next`. That page never sends back here while the gate says anything but "locked".
 *  Answers whose lock it is (the account), or null when that could not be read. */
export async function whileLocked(auth: () => Promise<{ checkSession(h: Headers, opts: { activity: false }): Promise<{ gate: string; userId?: string }> }>, next: string): Promise<string | null> {
  const h = await headers();
  let now: { gate: string; userId?: string };
  try {
    now = await (await auth()).checkSession(h, { activity: false });
  } catch {
    return null; // the form's own call reports it
  }
  if (now.gate === "anonymous" || now.gate === "reauth") redirect(signInFor(next));
  if (now.gate !== "locked") redirect(next);
  return now.userId ?? null;
}

/** Whether this account has a working authenticator right now. A step that was left halfway (a reload, a lost connection) asks this, so it goes
 *  on from where the account really is. No answer counts as `unknown`: the page as if nobody had left it. */
export async function hasAuthenticator(auth: () => Promise<{ ownSecurity(h: Headers): Promise<{ totpEnabled: boolean } | null> }>, unknown: boolean): Promise<boolean> {
  const h = await headers();
  try {
    return (await (await auth()).ownSecurity(h))?.totpEnabled ?? unknown;
  } catch {
    return unknown;
  }
}

/** Nothing to renew: this account has no authenticator and its roles ask for none. Its page would say that an old one is no longer valid. */
export async function needsNoAuthenticator(auth: () => Promise<{ ownSecurity(h: Headers): Promise<{ totpEnabled: boolean; totpRequired: boolean } | null> }>): Promise<boolean> {
  const h = await headers();
  try {
    const me = await (await auth()).ownSecurity(h);
    return me !== null && !me.totpEnabled && !me.totpRequired;
  } catch {
    return false;
  }
}

// Verifikasi: the password was accepted and the code is still owed. There is no session yet, only Better Auth's challenge cookie
// ("<prefix>.two_factor", which the browser drops when it expires). tests/auth/sign-in-steps.test.ts holds this name to the real one.
export async function needsChallenge(signIn: string): Promise<void> {
  if (!(await cookies()).getAll().some((c) => c.name.endsWith(".two_factor") && c.value)) redirect(signIn);
}
