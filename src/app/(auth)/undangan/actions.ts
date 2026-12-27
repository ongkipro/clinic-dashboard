"use server";
// Accept a staff invitation (UX-3, IAM-1: staff accounts by invitation only). The token
// names the invitation; a new account is created for the invited email with the IAM-1
// password policy, then the membership with the invited roles and branches
// (acceptWithNewAccount). An email that already has an account signs in first and accepts
// from the same page (acceptSignedInAction; HYG-AUDIT-2 G-30, IAM-3, TEN-11: one account, several
// memberships). TOTP roles enrol at the first sign-in (T-006 gate).
// The inviter sends the link personally (DEC-031 D1); it works once until it expires.
// HYG-AUDIT-69: the link is /undangan#<token>; the page's client component posts the token here (viewInvitationAction, then the
// accept actions). No action logs, stores or returns the token.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ROLE_LABEL } from "../../../components/shell/nav";
import { getAuth } from "../../../auth/instance";
import { LINK_TOKEN } from "../../../auth/link-token";
import { requiresTotp } from "../../../auth/policy";
import { untilWib } from "../until";
import { GONE, LOST, NO_ACCOUNT_MADE } from "./copy";
import { AccountExistsError, PasswordPolicyError } from "../../../auth/server";
import { appPool } from "../../../modules/org/context/store";
import { CommandError } from "../../../lib/command";
import { acceptInvite, acceptOwnerInvite, acceptOwnerWithNewAccount, acceptWithNewAccount, invitationCard, invitationReturn, lookupInvite, lookupOwnerInvite } from "../../../modules/org/staff/staff";
import { rememberInvitation } from "../../../modules/org/sign-in-look/device";
import { unsure } from "../../../lib/unsure";

/** `done`: the account is made; the form then signs in by itself. */
export type AcceptState = { error?: string; done?: true };
// ACCESS-01 (0214): such a pair can only stand in an invitation made before that rule.
const ROLES_APART = "Undangan ini memuat dua peran yang tidak boleh dipegang satu orang. Minta Owner atau Admin Pusat membatalkannya dan membuat undangan baru.";

// What the invitation page shows. Who is signed in decides the form: nobody → a new account (or "sign in first"); the invited
// email → accept with that account; another account → say so and offer Keluar; a sign-in step still due → finish it first. The
// email is shown to the person who holds the link only.
export type InvitationView =
  | { kind: "gone" }
  | {
      kind: "open";
      owner: boolean;
      displayName: string;
      clinic: string;
      roles: string[];
      email: string;
      branches: string[];
      invitedBy: string;
      until: string;
      /** The role needs an authenticator: two more steps follow the password. */
      totp: boolean;
      session: "anonymous" | "ok" | "unfinished" | "other";
      signedIn: string;
      /** Terima Kembali (0575): they have an account here. `again`: this sign-in ended with the old membership, so they sign in once more. */
      back: { day: string; started: boolean; again: boolean } | null;
    };
const longDay = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

// The invitation behind a posted token (it was the [token] page's server render before HYG-AUDIT-69).
export async function viewInvitationAction(token: unknown): Promise<InvitationView> {
  if (typeof token !== "string" || !LINK_TOKEN.test(token)) return { kind: "gone" };
  const pool = await appPool();
  const info = await lookupInvite(pool, token);
  // The first Owner of a new clinic (DEC-033): issued from the vendor console.
  const owner = info ? null : await lookupOwnerInvite(pool, token);
  const invited = info ?? owner;
  if (!invited) return { kind: "gone" };
  const card = await invitationCard(pool, token);
  if (!card) return { kind: "gone" };
  await rememberInvitation(token); // who holds the link sees the clinic's own look from here on
  const h = await headers();
  const auth = await getAuth();
  const now = await auth.checkSession(h, { activity: false });
  const gate = now.gate;
  const back = info ? await invitationReturn(pool, token, now.gate === "anonymous" ? null : now.sessionId) : null;
  const signedIn = gate === "anonymous" ? "" : ((await auth.ownSecurity(h))?.email ?? "");
  const session =
    gate === "anonymous" ? "anonymous" : signedIn.toLowerCase() !== invited.email.toLowerCase() ? "other" : gate === "ok" ? "ok" : "unfinished";
  return {
    kind: "open",
    owner: !info,
    displayName: invited.displayName,
    clinic: invited.clinic,
    roles: info ? info.roles.map((r) => ROLE_LABEL[r]) : [],
    email: invited.email,
    branches: card.branches,
    invitedBy: info ? card.invitedBy : "Tim KlinikMu",
    until: untilWib(card.expiresAt),
    totp: info ? requiresTotp(info.roles) : true,
    session,
    signedIn,
    back: back && { day: longDay.format(new Date(`${back.startOn}T00:00:00Z`)), started: back.started, again: back.oldSession },
  };
}

export async function acceptAction(_prev: AcceptState, form: FormData): Promise<AcceptState> {
  const token = form.get("token");
  const password = form.get("password");
  const confirm = form.get("confirm");
  if (typeof token !== "string" || !LINK_TOKEN.test(token)) return { error: GONE };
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
    if (e instanceof CommandError && e.code === "ERR_ROLE_CONFLICT") return { error: ROLES_APART };
    if (e instanceof AccountExistsError) return { error: NO_ACCOUNT_MADE };
    return { error: unsure("undangan", e, LOST) };
  }
  if (!accepted) return { error: GONE };
  return { done: true };
}

// G-30: the signed-in account accepts. The account comes from the server-side session only (never the form); the database
// checks that its email is the invited one and that it is not already a member of that clinic (staff_invite_accept,
// tenant_owner_invite_accept), and adds the membership.
export async function acceptSignedInAction(_prev: AcceptState, form: FormData): Promise<AcceptState> {
  const token = form.get("token");
  if (typeof token !== "string" || !LINK_TOKEN.test(token)) return { error: GONE };
  const session = await (await getAuth()).checkSession(await headers(), { activity: false });
  if (session.gate !== "ok") return { error: "Masuk kembali dengan email undangan, lalu buka tautan ini lagi." };
  try {
    const pool = await appPool();
    const back = await invitationReturn(pool, token, session.sessionId);
    if (back && !back.started) return { error: "Undangan ini baru bisa diterima pada hari kerja pertama Anda." };
    if (back?.oldSession) return { error: "Keluar dulu, lalu masuk kembali dengan email undangan dan buka tautan ini lagi." };
    if (await lookupOwnerInvite(pool, token)) await acceptOwnerInvite(pool, token, session.userId);
    else await acceptInvite(pool, token, session.userId);
  } catch (e) {
    if (!(e instanceof CommandError)) return { error: unsure("undangan", e, LOST) };
    if (e.code === "ERR_FORBIDDEN") return { error: "Undangan ini untuk email lain. Keluar, lalu masuk dengan email undangan." };
    if (e.code === "ERR_ROLE_CONFLICT") return { error: ROLES_APART };
    if (e.code === "ERR_VERSION_CONFLICT") return { error: "Akun Anda sudah terdaftar di klinik ini. Buka Ganti Klinik di menu Saya." };
    return { error: GONE };
  }
  redirect("/saya/klinik");
}
