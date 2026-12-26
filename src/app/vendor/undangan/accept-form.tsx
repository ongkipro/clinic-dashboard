"use client";
import { callAuth } from "../../(auth)/client";
import { LinkPasswordForm } from "../_lib/link-form";

export const GONE = { what: "Undangan ini tidak berlaku lagi.", ask: "Kalau sudah pernah Anda terima, langsung masuk. Kalau belum, minta undangan baru dari Pemilik Platform." } as const;
// ACCESS: the same words whatever the reason, so the holder of a link never learns whether the address has an account (IAM-10 decides).
const WORDS = { INVITE_REFUSED: "Akun belum bisa dibuat dari undangan ini. Hubungi Pemilik Platform." };

// The ordinary sign-in of the console with what was just typed; without it, the sign-in page says the invitation is accepted.
async function signIn(email: string, password: string, otherwise: () => void) {
  const r = await callAuth("/sign-in/email", { email, password }, "/vendor/api/auth");
  if (r.ok && !r.data.twoFactorRedirect) window.location.replace("/vendor");
  else otherwise();
}

export function MemberAcceptForm({ token, email, onGone }: { token: string; email: string; onGone: () => void }) {
  return <LinkPasswordForm base="/vendor/undangan" action="staff-invite-accept" token={token} email={email} label="Terima Undangan" words={WORDS} done={(password) => signIn(email, password, () => window.location.replace("/vendor/masuk?undangan=diterima"))} gone={(password) => signIn(email, password, onGone)} />;
}
