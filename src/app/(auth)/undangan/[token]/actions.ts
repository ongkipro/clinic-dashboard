"use server";
// Accept a staff invitation (UX-3, IAM-1: staff accounts by invitation only). The token
// names the invitation; a new account is created for the invited email with the IAM-1
// password policy, then the membership with the invited roles and branches
// (acceptWithNewAccount). An email that already has an account signs in first and accepts
// from the same page (acceptSignedInAction; HYG-AUDIT-2 G-30, IAM-3, TEN-11: one account, several
// memberships). TOTP roles enrol at the first sign-in (T-006 gate).
// The inviter sends the link personally (DEC-031 D1); it works once until it expires.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "../../../../auth/instance";
import { AccountExistsError, PasswordPolicyError } from "../../../../auth/server";
import { appPool } from "../../../../modules/org/context/store";
import { CommandError } from "../../../../lib/command";
import { acceptInvite, acceptOwnerInvite, acceptOwnerWithNewAccount, acceptWithNewAccount, lookupOwnerInvite } from "../../../../modules/org/staff/staff";

export type AcceptState = { error?: string };

const GONE = "Undangan sudah tidak berlaku. Minta undangan baru ke klinik Anda.";

export async function acceptAction(_prev: AcceptState, form: FormData): Promise<AcceptState> {
  const token = form.get("token");
  const password = form.get("password");
  const confirm = form.get("confirm");
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) return { error: "Undangan tidak valid." };
  if (typeof password !== "string" || typeof confirm !== "string" || password.length > 128) return { error: "Masukkan kata sandi." };
  if (password !== confirm) return { error: "Kedua kata sandi tidak sama." };
  let accepted;
  try {
    const pool = await appPool();
    // The same link path serves the first-owner invitation (DEC-033); its token lives in
    // another table, so at most one of the two lookups matches.
    accepted = (await lookupOwnerInvite(pool, token))
      ? await acceptOwnerWithNewAccount(pool, await getAuth(), token, password)
      : await acceptWithNewAccount(pool, await getAuth(), token, password);
  } catch (e) {
    if (e instanceof PasswordPolicyError) return { error: e.message };
    if (e instanceof AccountExistsError) return { error: "Email ini sudah punya akun. Masuk dengan akun itu, lalu buka tautan undangan ini lagi untuk menerimanya." };
    throw e;
  }
  if (!accepted) return { error: GONE };
  redirect("/masuk?undangan=diterima");
}

// G-30: the signed-in account accepts. The account comes from the server-side session only (never the form); the database
// checks that its email is the invited one and that it is not already a member of that clinic (staff_invite_accept,
// tenant_owner_invite_accept), and adds the membership.
export async function acceptSignedInAction(_prev: AcceptState, form: FormData): Promise<AcceptState> {
  const token = form.get("token");
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) return { error: "Undangan tidak valid." };
  const session = await (await getAuth()).checkSession(await headers(), { activity: false });
  if (session.gate !== "ok") return { error: "Masuk kembali dengan email undangan, lalu buka tautan ini lagi." };
  try {
    const pool = await appPool();
    if (await lookupOwnerInvite(pool, token)) await acceptOwnerInvite(pool, token, session.userId);
    else await acceptInvite(pool, token, session.userId);
  } catch (e) {
    if (!(e instanceof CommandError)) throw e;
    if (e.code === "ERR_FORBIDDEN") return { error: "Undangan ini untuk email lain. Keluar, lalu masuk dengan email undangan." };
    if (e.code === "ERR_VERSION_CONFLICT") return { error: "Akun Anda sudah terdaftar di klinik ini. Buka Ganti Klinik di menu Saya." };
    return { error: GONE };
  }
  redirect("/saya/klinik");
}
