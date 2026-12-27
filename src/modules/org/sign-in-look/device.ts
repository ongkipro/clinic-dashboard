// Which clinic this browser belongs to, before the sign-in (DEC-368): a cookie with the key of the clinic's link. It comes from that link, from a finished sign-in, a change of
// clinic or an open invitation, and never from anything typed on the sign-in page, so the page tells nobody whether a clinic or an account exists. It grants nothing.
// No step here may stop a sign-in: whatever fails, the page is the one of KlinikMu.
import "server-only";
import { createHash } from "node:crypto";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { cache } from "react";
import type { ActiveContext } from "../context/context";
import { withTenantContext } from "../../../db/rls/context";
import { APP_ICONS } from "../../../lib/icons";
import { logFailure } from "../../../lib/log";
import { appPool } from "../context/store";
import { LINK_KEY, linkKeyFor, lookByKey, type SignInLook } from "./look";

export const LOOK_COOKIE = "clinic_look";
export type DeviceLook = SignInLook & { base: string };

export const lookBase = (key: string) => `/masuk/klinik/${key}`;
/** The look of this device, once per page. */
export const deviceLook = cache(async (): Promise<DeviceLook | null> => {
  const key = (await cookies()).get(LOOK_COOKIE)?.value;
  if (!key || !LINK_KEY.test(key) || !process.env.APP_DATABASE_URL) return null;
  try {
    const look = await lookByKey(await appPool(), key);
    return look && { ...look, base: lookBase(key) };
  } catch (e) {
    logFailure("sign_in_look_failed", e);
    return null;
  }
});

/** Null forgets. Only in a server action or a route. */
export async function rememberLook(key: string | null): Promise<void> {
  const jar = await cookies();
  if (key === null) {
    if (jar.get(LOOK_COOKIE)) jar.delete(LOOK_COOKIE);
  } else if (jar.get(LOOK_COOKIE)?.value !== key) {
    jar.set(LOOK_COOKIE, key, { httpOnly: true, sameSite: "lax", secure: process.env.APP_URL?.startsWith("https://") ?? true, path: "/", maxAge: 60 * 60 * 24 * 365 });
  }
}
/** The clinic somebody just signed in to, or changed to. */
export async function rememberClinic(context: ActiveContext["context"]): Promise<void> {
  try {
    await rememberLook(await withTenantContext(await appPool(), context, (db) => linkKeyFor(db)));
  } catch (e) {
    logFailure("sign_in_look_remember_failed", e);
  }
}
/** Only for an invitation that is open. A clinic without a look of its own forgets the one before. */
export async function rememberInvitation(token: string): Promise<void> {
  try {
    await rememberLook(await linkKeyFor(await appPool(), createHash("sha256").update(token).digest("hex")));
  } catch (e) {
    logFailure("sign_in_look_remember_failed", e);
  }
}

/** Icons and manifest of the staff app on this device: the clinic's where it has its own, else ours. */
export async function lookIcons(): Promise<Pick<Metadata, "icons" | "manifest" | "appleWebApp">> {
  const look = await deviceLook();
  if (!look) return APP_ICONS;
  const png = (file: string, side: number) => ({ url: `${look.base}/${file}`, type: "image/png", sizes: `${side}x${side}` });
  return {
    icons: look.icon48 && look.icon192 ? { icon: [png(look.icon48, 48), png(look.icon192, 192)], apple: png(look.icon192, 192) } : APP_ICONS.icons,
    manifest: `${look.base}/manifest.webmanifest`,
    appleWebApp: { capable: true, title: look.name, statusBarStyle: "default" },
  };
}
