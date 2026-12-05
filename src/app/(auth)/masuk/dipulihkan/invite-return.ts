// G-30 (HYG-AUDIT-69): true when this browser left an invitation to sign in (INVITE_RETURN_COOKIE, a flag set by /undangan, never a
// token). /masuk/dipulihkan then sends the person back to /undangan, which finds the token in the tab and clears the flag.
import { cookies } from "next/headers";
import { INVITE_RETURN_COOKIE } from "../../../../auth/link-token";

export async function returnsToInvitation(): Promise<boolean> {
  return (await cookies()).get(INVITE_RETURN_COOKIE)?.value === "1";
}
