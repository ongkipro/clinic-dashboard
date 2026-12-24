// A sign-in step opened without what it works on is a dead end: its API refuses every answer. The page sends the person to the
// sign-in screen instead, before its form renders. This is navigation only; who may do what stays with the auth API (src/auth/server.ts).
// No loop is possible: the sign-in screens never redirect on their own.
import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

type SessionReader = { checkSession(h: Headers, opts: { activity: false }): Promise<{ gate: string }> };

// Enrolment and lock screen: they need a session in any state. A locked session or one still owing its second factor stays here
// ("anonymous" is the same answer every page gate uses). A failed read keeps the screen; the form's own call reports it.
export async function needsSession(auth: () => Promise<SessionReader>, signIn: string): Promise<void> {
  const h = await headers();
  let gate: string | undefined;
  try {
    gate = (await (await auth()).checkSession(h, { activity: false })).gate;
  } catch {
    return;
  }
  if (gate === "anonymous") redirect(signIn);
}

// Verifikasi: the password was accepted and the code is still owed. There is no session yet, only Better Auth's challenge cookie
// ("<prefix>.two_factor", which the browser drops when it expires). tests/auth/sign-in-steps.test.ts holds this name to the real one.
export async function needsChallenge(signIn: string): Promise<void> {
  if (!(await cookies()).getAll().some((c) => c.name.endsWith(".two_factor") && c.value)) redirect(signIn);
}
