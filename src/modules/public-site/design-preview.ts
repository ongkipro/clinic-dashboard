// The link of a preview of a custom design (CLINIC-SITE.md 6.4): /pratinjau/<token>/ on the booking host. The token names slug, design, contract and its end,
// signed; nothing is stored. It opens published content only, so a passed-on link shows nothing a patient could not read; it ends after 30 minutes.
import { createHmac, timingSafeEqual } from "node:crypto";
import { publicBookingHmacKey } from "./booking/db";
import { clinicSiteConfig } from "./hosts";

export type DesignPreview = { slug: string; key: string; contract: number };
export const PREVIEW_MINUTES = 30;
type Env = Partial<Record<string, string>>;

const sign = (body: string, env: Env) => createHmac("sha256", publicBookingHmacKey(env)).update(`design-preview:${body}`, "utf8").digest("base64url");

export function previewToken(p: DesignPreview, now = Date.now(), env: Env = process.env): string {
  const body = Buffer.from(JSON.stringify([p.slug, p.key, p.contract, Math.floor(now / 1000) + PREVIEW_MINUTES * 60])).toString("base64url");
  return `${body}.${sign(body, env)}`;
}

export function readPreviewToken(token: string, now = Date.now(), env: Env = process.env): DesignPreview | null {
  if (token.length > 400) return null;
  const [body, mac, ...rest] = token.split(".");
  if (!body || !mac || rest.length > 0) return null;
  const a = Buffer.from(mac), b = Buffer.from(sign(body, env));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const [slug, key, contract, end] = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as [string, string, number, number]; // ours: the signature held
  return end * 1000 > now ? { slug, key, contract } : null;
}

/** Null without a booking host (a developer's machine without hosts). */
export function previewUrl(p: DesignPreview, env: Env = process.env): string | null {
  const host = env.BOOKING_HOST?.trim();
  return host ? `${clinicSiteConfig(env).scheme}://${host}/pratinjau/${previewToken(p, Date.now(), env)}` : null;
}
