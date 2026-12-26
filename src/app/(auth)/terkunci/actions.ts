"use server";
// IAM-7: unlock an idle-locked front-desk session by re-entering the password. The
// session comes from the request cookies; the action trusts nothing else from the
// client. Wrong passwords count toward the RATE-2 lockout (src/auth/server.ts).
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "../../../auth/instance";
import { signInFor } from "../../../lib/return-to";
import { requestContext, sessionIsOf } from "../../../modules/org/context/store";
import { clinicPage } from "../areas";

export type UnlockState = { error?: string };
// The cover over an open page (components/shell/lock-cover.tsx): `open` lifts it, `other` loads the page again, because the session of this
// browser belongs to somebody else than the person the page was drawn for.
// `ended`: the session is over (12 hours, five wrong passwords, ended from another device); the cover then asks for the whole sign-in, so the page
// under it and what was typed there stay.
export type CoverState = { error?: string; open?: true; other?: true; ended?: true };

const ENDED = Symbol("ended");

// null = the password was right and the session is open again.
async function check(form: FormData): Promise<string | typeof ENDED | null> {
  const password = form.get("password");
  if (typeof password !== "string" || password.length === 0 || password.length > 128) return "Masukkan kata sandi.";
  const auth = await getAuth();
  const h = await headers();
  if ((await auth.checkSession(h, { activity: false })).gate === "anonymous") return ENDED;
  if (await auth.unlock(h, password)) return null;
  if ((await auth.checkSession(h, { activity: false })).gate === "anonymous") return ENDED;
  return "Kata sandi salah.";
}

export async function unlockAction(_prev: UnlockState, form: FormData): Promise<UnlockState> {
  // Somebody else signed in in another tab since this screen was drawn: no password of the first person is tried on their session. "/" leads
  // them to their own lock screen or home.
  const drawn = form.get("akun");
  const now = await (await getAuth()).checkSession(await headers(), { activity: false });
  if (now.gate !== "anonymous") {
    // Pressed before that part of the screen arrived: whose password this is can not be told, so it is not tried.
    if (typeof drawn !== "string") return { error: "Layar ini belum siap. Coba lagi. Kalau masih sama, muat ulang halaman." };
    if (now.userId !== drawn) redirect("/");
  }
  const asked = clinicPage(form.get("ke")); // the page that was opened while the session was locked (unlockFor)
  const error = await check(form);
  if (error === ENDED) redirect(signInFor(asked)); // without one the tab still knows its page (shell/last-page.ts)
  if (error) return { error };
  if (asked !== "/") redirect(asked);
  const staff = form.get("staf"); // the page of the person before is not for the next one
  redirect(typeof staff === "string" && staff && (await sessionIsOf(staff)) === false ? "/" : clinicPage(form.get("halaman")));
}

export async function liftCoverAction(_prev: CoverState, form: FormData): Promise<CoverState> {
  // First whose session it is: passwords of the person the page was drawn for are never counted against somebody else.
  if ((await sessionIsOf(String(form.get("staf")))) === false) return { other: true };
  const error = await check(form);
  if (error === ENDED) return { ended: true };
  if (error) return { error };
  const rc = await requestContext({ activity: true });
  return rc.kind === "ok" && rc.active.context.staffId === form.get("staf") ? { open: true } : { other: true };
}
