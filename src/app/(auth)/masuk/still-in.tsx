// Who opens /masuk from a bookmark while the session of this browser still holds sees whose it is and goes on, instead of typing password and code again
// (AU-people-settings-19). The form stays for somebody else. A locked session goes on too: the way leads over the lock screen. Render inside <Suspense>.
import Link from "next/link";
import { headers } from "next/headers";
import type { Auth } from "../../../auth/server";
import { clinicPage } from "../areas";
import s from "../auth.module.css";

export async function StillIn({ auth, searchParams }: { auth: () => Promise<Pick<Auth, "checkSession" | "ownSecurity">>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const to = clinicPage((await searchParams).ke);
  const h = await headers();
  let email: string | undefined;
  try {
    const a = await auth();
    if (["ok", "locked"].includes((await a.checkSession(h, { activity: false })).gate)) email = (await a.ownSecurity(h))?.email;
  } catch {
    return null; // the form reports what does not work
  }
  if (!email) return null;
  return (
    <p className={s.account}>
      <span>Anda masih masuk sebagai <strong>{email}</strong>. <Link href={to} prefetch={false} className={s.accountLink}>Lanjutkan</Link></span>
    </p>
  );
}
