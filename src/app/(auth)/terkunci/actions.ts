"use server";
// IAM-7: unlock an idle-locked front-desk session by re-entering the password. The
// session comes from the request cookies; the action trusts nothing else from the
// client. Wrong passwords count toward the RATE-2 lockout (src/auth/server.ts).
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "../../../auth/instance";
import { NAV } from "../../../components/shell/nav";
import { lockedPage } from "../../../lib/return-to";
import { requestContext } from "../../../modules/org/context/store";

export type UnlockState = { error?: string };
// The cover over an open page (components/shell/lock-cover.tsx): `open` lifts it, `other` loads the page again, because the session of this
// browser belongs to somebody else than the person the page was drawn for.
export type CoverState = { error?: string; open?: true; other?: true };

const AREAS = new Set([...NAV.flatMap((g) => g.pages.map((p) => p.href.split(/[/?]/)[1])), "saya"].filter(Boolean));

// null = the password was right and the session is open again. A session that has ended goes to the sign-in screen.
async function check(form: FormData): Promise<string | null> {
  const password = form.get("password");
  if (typeof password !== "string" || password.length === 0 || password.length > 128) return "Masukkan kata sandi.";
  const auth = await getAuth();
  const h = await headers();
  if ((await auth.checkSession(h, { activity: false })).gate === "anonymous") redirect("/masuk");
  if (await auth.unlock(h, password)) return null;
  if ((await auth.checkSession(h, { activity: false })).gate === "anonymous") redirect("/masuk");
  return "Kata sandi salah.";
}

export async function unlockAction(_prev: UnlockState, form: FormData): Promise<UnlockState> {
  const error = await check(form);
  if (error) return { error };
  redirect(lockedPage(form.get("halaman"), AREAS));
}

export async function liftCoverAction(_prev: CoverState, form: FormData): Promise<CoverState> {
  const error = await check(form);
  if (error) return { error };
  const rc = await requestContext({ activity: true });
  return rc.kind === "ok" && rc.active.context.staffId === form.get("staf") ? { open: true } : { other: true };
}
